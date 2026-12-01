import { createClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { requireAuthWithRoles } from '../../../../lib/auth/request-auth'
import { VALID_ROLES, type RoleId } from '../../../../lib/auth/role-security'
import { supabaseAdmin } from '../../../../lib/supabase/server'

export async function POST(req: Request) {
  try {
    const auth = await requireAuthWithRoles(req, ['admin'])
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

    const body: unknown = await req.json()
    const userId = typeof body === 'object' && body !== null && 'user_id' in body ? body.user_id : null
    if (typeof userId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
      return NextResponse.json({ error: 'invalid user_id' }, { status: 400 })
    }

    const profile = await supabaseAdmin.from('users')
      .select('user_id,email,is_active,current_role_id')
      .eq('user_id', userId).maybeSingle()
    if (profile.error) throw profile.error
    if (!profile.data || profile.data.is_active !== true) {
      return NextResponse.json({ error: '有効なユーザーが見つかりません' }, { status: 404 })
    }

    const roles = await supabaseAdmin.from('user_roles').select('role_id').eq('user_id', userId)
    if (roles.error) throw roles.error
    const assignedRoles = roles.data.map((row) => row.role_id as string)
    const currentRole = profile.data.current_role_id as string | null
    if (assignedRoles.includes('admin') || currentRole === 'admin' || userId === auth.identity.userId) {
      return NextResponse.json({ error: '管理者には切り替えられません' }, { status: 403 })
    }
    if (!currentRole || !VALID_ROLES.includes(currentRole as RoleId) || !assignedRoles.includes(currentRole)) {
      return NextResponse.json({ error: 'ユーザーのロールを確認してください' }, { status: 400 })
    }

    const target = await supabaseAdmin.auth.admin.getUserById(userId)
    if (target.error || !target.data.user?.email || !target.data.user.email_confirmed_at || target.data.user.email !== profile.data.email) {
      return NextResponse.json({ error: '対象の認証アカウントを確認できません' }, { status: 400 })
    }

    // Record the request before creating credentials; do not allow unrecorded impersonation.
    const audit = await supabaseAdmin.from('impersonation_audit').insert({
      admin_user_id: auth.identity.userId,
      target_user_id: userId,
    })
    if (audit.error) throw audit.error

    const link = await supabaseAdmin.auth.admin.generateLink({
      type: 'magiclink',
      email: target.data.user.email,
    })
    if (link.error) throw link.error
    if (link.data.user.id !== userId) throw new Error('Generated link does not match target user')

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (!url || !anonKey) throw new Error('Missing Supabase configuration')
    const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const verified = await client.auth.verifyOtp({ token_hash: link.data.properties.hashed_token, type: 'magiclink' })
    if (verified.error) throw verified.error
    if (!verified.data.session || verified.data.user?.id !== userId) throw new Error('Invalid target session')

    return NextResponse.json({
      access_token: verified.data.session.access_token,
      refresh_token: verified.data.session.refresh_token,
      role: currentRole,
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    console.error('Impersonation failed:', error)
    return NextResponse.json({ error: 'ユーザーの切替に失敗しました。設定と監査記録を確認してください。' }, { status: 500 })
  }
}
