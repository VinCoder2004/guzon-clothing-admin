import React, { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { isSupabaseConfigured, supabase } from './supabase.js'
import './style.css'

function SetupNotice() {
  return <div style={styles.page}><div style={styles.card}><div style={styles.logo}>P</div><h1 style={styles.title}>Connect your Supabase project</h1><p style={styles.muted}>The frontend is ready for Supabase Authentication. Add your project URL and publishable key to the local <code>.env</code> file, then restart Vite.</p><div style={styles.code}>VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co<br/>VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY</div><p style={styles.hint}>Find these values in Supabase → Project Settings → API Keys. Use the publishable key only. Never put your service_role or secret key in a browser app.</p></div></div>
}

function Login({ onSignedIn }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('')
    const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    if (authError) { setError(authError.message); setBusy(false); return }
    await onSignedIn()
    setBusy(false)
  }
  return <div style={styles.page}><form onSubmit={submit} style={styles.card}><div style={styles.logo}>P</div><div style={styles.eyebrow}>P Retail Company · Retail Operations</div><h1 style={styles.title}>Welcome back</h1><p style={styles.muted}>Sign in to your P Retail Clothing workspace.</p><label style={styles.label}>Email address</label><div style={styles.inputWrap}><input style={styles.input} type="email" autoComplete="username" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@company.com"/></div><label style={styles.label}>Password</label><div style={styles.inputWrap}><input style={styles.input} type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Enter your password"/></div>{error&&<div style={styles.error}>{error}</div>}<button style={styles.button} disabled={busy}>{busy?'Signing in…':'Sign in'}</button><div style={styles.secure}>Secured with Supabase Authentication</div></form></div>
}

function ProfileError({ message, onRetry, onSignOut }) {
  return <div style={styles.page}><div style={styles.card}><h1 style={styles.title}>Staff profile unavailable</h1><p style={styles.muted}>{message}</p><p style={styles.hint}>Your Auth account must have an active matching row in <code>public.user_staff</code>. Ask the organization administrator to verify your profile and role.</p><button style={styles.button} onClick={onRetry}>Retry</button><button style={styles.secondary} onClick={onSignOut}>Sign out</button></div></div>
}

function AuthGate() {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [profileError, setProfileError] = useState('')

  const loadProfile = useCallback(async (currentSession) => {
    if (!currentSession?.user) { setProfile(null); setProfileError(''); return }
    const { data, error } = await supabase.from('user_staff')
      .select('user_id, org_id, role_id, full_name, email, account_status, roles(role_name, permission_level), organizations(org_name)')
      .eq('user_id', currentSession.user.id).maybeSingle()
    if (error) { setProfile(null); setProfileError(error.message); return }
    if (!data || data.account_status !== 'active') { setProfile(null); setProfileError('No active staff profile was found for this account.'); return }
    setProfile(data); setProfileError('')
  }, [])

  useEffect(() => {
    let alive = true
    if (!isSupabaseConfigured) { setLoading(false); return }
    supabase.auth.getSession().then(async ({ data }) => {
      if (!alive) return
      setSession(data.session)
      await loadProfile(data.session)
      if (alive) setLoading(false)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      if (!nextSession) { setProfile(null); setProfileError('') }
      else setTimeout(() => loadProfile(nextSession), 0)
    })
    return () => { alive = false; listener.subscription.unsubscribe() }
  }, [loadProfile])

  const refreshProfile = async () => { setLoading(true); await loadProfile(session); setLoading(false) }
  const signOut = async () => { await supabase.auth.signOut(); setSession(null); setProfile(null) }
  if (!isSupabaseConfigured) return <SetupNotice />
  if (loading) return <div style={styles.page}><div style={styles.muted}>Loading secure workspace…</div></div>
  if (!session) return <Login onSignedIn={async () => { const { data } = await supabase.auth.getSession(); setSession(data.session); await loadProfile(data.session) }} />
  if (profileError || !profile) return <ProfileError message={profileError || 'Staff profile unavailable.'} onRetry={refreshProfile} onSignOut={signOut}/>
  return <App authProfile={profile} onSignOut={signOut}/>
}

const styles = {
  page:{minHeight:'100vh',display:'grid',placeItems:'center',background:'#f5f7fa',padding:24,fontFamily:'Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif',fontSize:14,lineHeight:1.5,color:'#1e2b3c'},
  card:{width:'100%',maxWidth:420,background:'#fff',border:'1px solid #e3e8ef',borderRadius:12,padding:32,boxShadow:'0 12px 40px rgba(23,43,77,.08)'},
  logo:{width:44,height:44,display:'grid',placeItems:'center',borderRadius:10,background:'#2864db',color:'#fff',fontSize:20,fontWeight:700,marginBottom:20},
  eyebrow:{fontSize:12,fontWeight:500,color:'#64748b'},
  title:{fontSize:24,lineHeight:1.25,margin:'6px 0 4px',fontWeight:650,letterSpacing:'-.01em'},
  muted:{color:'#64748b',lineHeight:1.6,fontSize:14,margin:'0 0 4px'},
  label:{display:'block',fontSize:13,fontWeight:600,color:'#475569',margin:'20px 0 6px'},
  inputWrap:{display:'flex',alignItems:'center',border:'1px solid #e3e8ef',borderRadius:6,padding:'0 12px',background:'#fff'},
  input:{height:42,border:0,outline:0,flex:1,minWidth:0,fontSize:14,background:'transparent',color:'#1e2b3c'},
  button:{width:'100%',height:42,marginTop:24,border:0,borderRadius:6,background:'#2864db',color:'#fff',fontSize:14,fontWeight:600,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',gap:8},
  secondary:{width:'100%',height:42,marginTop:10,border:'1px solid #e3e8ef',borderRadius:6,background:'#fff',color:'#475569',fontSize:14,fontWeight:600,cursor:'pointer'},
  secure:{textAlign:'center',color:'#64748b',fontSize:12,marginTop:20},
  error:{background:'#fdeeed',color:'#b83f39',border:'1px solid #f6c9c6',padding:'10px 12px',borderRadius:6,fontSize:13,marginTop:16},
  code:{background:'#f5f7fa',padding:14,borderRadius:8,fontSize:12,lineHeight:1.8,overflowWrap:'anywhere',marginTop:18},
  hint:{fontSize:13,color:'#64748b',lineHeight:1.6,marginTop:16}
}

createRoot(document.getElementById('root')).render(<React.StrictMode><AuthGate /></React.StrictMode>)
