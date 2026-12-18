'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

type Story = {
  id: string
  user_id: string
  text_content: string | null
  media_path: string | null
  media_kind: 'image' | 'video' | null
  created_at: string
  expires_at: string
  profiles?: { username: string; full_name: string | null; avatar_url: string | null } | null
  signed_url?: string
}

export function StoriesPanel({ userId }: { userId: string }) {
  const supabase = useMemo(() => createClient(), [])
  const [stories, setStories] = useState<Story[]>([])
  const [draft, setDraft] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [active, setActive] = useState<Story | null>(null)

  const loadStories = useCallback(async () => {
    const { data, error: loadError } = await supabase
      .from('story_posts')
      .select('id,user_id,text_content,media_path,media_kind,created_at,expires_at,profiles(username,full_name,avatar_url)')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(100)
    if (loadError) { setError(loadError.message); return }
    const rows = (data ?? []) as unknown as Story[]
    const ownerIds = [...new Set(rows.map((story) => story.user_id))]
    const { data: profiles } = ownerIds.length
      ? await supabase.from('profiles').select('id,username,full_name,avatar_url').in('id', ownerIds)
      : { data: [] }
    const profileById = new Map((profiles ?? []).map((profile) => [profile.id, profile]))
    const withProfiles = rows.map((story) => ({ ...story, profiles: profileById.get(story.user_id) ?? null }))
    const withUrls = await Promise.all(withProfiles.map(async (story) => {
      if (!story.media_path) return story
      const { data: signed } = await supabase.storage.from('story-media').createSignedUrl(story.media_path, 900)
      return { ...story, signed_url: signed?.signedUrl ?? '' }
    }))
    setStories(withUrls)
  }, [supabase])

  useEffect(() => { void loadStories() }, [loadStories])
  useEffect(() => {
    const channel = supabase.channel(`stories:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'story_posts' }, () => void loadStories())
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [supabase, userId, loadStories])

  async function publishStory() {
    if (!draft.trim() && !file) return
    setBusy(true); setError(''); setNotice('')
    try {
      let mediaPath: string | null = null
      let mediaKind: 'image' | 'video' | null = null
      if (file) {
        if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) throw new Error('Choose an image or video file.')
        if (file.size > 20 * 1024 * 1024) throw new Error('Story media must be 20 MB or smaller.')
        const extension = file.name.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '') || 'bin'
        mediaPath = `${userId}/${crypto.randomUUID()}.${extension}`
        const { error: uploadError } = await supabase.storage.from('story-media').upload(mediaPath, file, { contentType: file.type, upsert: false })
        if (uploadError) throw uploadError
        mediaKind = file.type.startsWith('video/') ? 'video' : 'image'
      }
      const { error: insertError } = await supabase.from('story_posts').insert({
        user_id: userId, text_content: draft.trim() || null, media_path: mediaPath, media_kind: mediaKind,
      })
      if (insertError) {
        if (mediaPath) await supabase.storage.from('story-media').remove([mediaPath])
        throw insertError
      }
      setDraft(''); setFile(null); setNotice('Your story is live for 24 hours.')
      await loadStories()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not publish this story.')
    } finally { setBusy(false) }
  }

  async function removeStory(story: Story) {
    const { error: deleteError } = await supabase.from('story_posts').delete().eq('id', story.id).eq('user_id', userId)
    if (deleteError) { setError(deleteError.message); return }
    if (story.media_path) await supabase.storage.from('story-media').remove([story.media_path])
    setActive(null); await loadStories()
  }

  const mine = stories.filter((story) => story.user_id === userId)
  const others = stories.filter((story) => story.user_id !== userId)
  const grouped = others.reduce<Record<string, Story[]>>((groups, story) => {
    groups[story.user_id] = [...(groups[story.user_id] ?? []), story]
    return groups
  }, {})

  return (
    <section className="content-stack story-workspace">
      <div className="inbox-title-row">
        <div><p className="eyebrow">UPDATES</p><h3>Stories</h3><p className="muted">Photos, clips and little moments. Stories disappear after 24 hours.</p></div>
        <span className="story-live-pill">● Friends only</span>
      </div>
      <div className="story-composer glass-panel">
        <div className="story-composer-heading"><span className="story-create-avatar">＋</span><div><strong>Add to your story</strong><small>Share something with accepted friends</small></div></div>
        <textarea value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={500} placeholder="What would you like to share?" rows={3} />
        <div className="story-composer-actions">
          <label className="story-file-button">＋ Photo / video<input type="file" accept="image/*,video/*" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
          <span className="muted story-file-name">{file?.name ?? 'Optional · up to 20 MB'}</span>
          <button type="button" className="button button-primary" disabled={busy || (!draft.trim() && !file)} onClick={() => void publishStory()}>{busy ? 'Sharing…' : 'Share story'}</button>
        </div>
        {error && <p className="story-feedback error-text">{error}</p>}
        {notice && <p className="story-feedback success-text">{notice}</p>}
      </div>
      <div className="story-section-heading"><h4>Your story</h4><span>{mine.length ? `${mine.length} active` : 'Nothing shared yet'}</span></div>
      {mine.length > 0 ? <div className="story-card-grid">{mine.map((story) => <button type="button" className="story-card" key={story.id} onClick={() => setActive(story)}>
        {story.signed_url && story.media_kind === 'image' ? <img src={story.signed_url} alt="" /> : story.signed_url && story.media_kind === 'video' ? <video src={story.signed_url} muted /> : <span className="story-text-preview">{story.text_content}</span>}
        <span className="story-card-caption">Your story · {new Date(story.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
      </button>)}</div> : <div className="story-empty glass-panel">Your first story starts here. Add a photo, short clip or text update above.</div>}
      <div className="story-section-heading"><h4>Recent updates</h4><span>{Object.keys(grouped).length} friends</span></div>
      {Object.keys(grouped).length ? <div className="story-friend-list">{Object.entries(grouped).map(([friendId, friendStories]) => {
        const first = friendStories[0]
        const name = first.profiles?.full_name || first.profiles?.username || 'Connectly friend'
        return <button type="button" className="story-friend-row" key={friendId} onClick={() => setActive(first)}>
          <span className="story-ring"><span className="story-friend-avatar">{first.profiles?.avatar_url ? <img src={first.profiles.avatar_url} alt="" /> : name.slice(0, 1).toUpperCase()}</span></span>
          <span className="story-friend-copy"><strong>{name}</strong><small>{friendStories.length} update{friendStories.length === 1 ? '' : 's'} · {new Date(first.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small></span>
          <span className="story-chevron">›</span>
        </button>
      })}</div> : <div className="story-empty glass-panel">When your friends share a story, it will appear here.</div>}
      {active && <div className="story-viewer-backdrop" role="presentation" onClick={() => setActive(null)}>
        <article className="story-viewer" role="dialog" aria-modal="true" aria-label="Story" onClick={(event) => event.stopPropagation()}>
          <button type="button" className="story-viewer-close" onClick={() => setActive(null)} aria-label="Close story">×</button>
          <div className="story-viewer-progress"><span /></div>
          <div className="story-viewer-author">{active.user_id === userId ? 'Your story' : active.profiles?.full_name || active.profiles?.username || 'Friend'} · {new Date(active.created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
          {active.signed_url && active.media_kind === 'image' && <img className="story-viewer-media" src={active.signed_url} alt="Story" />}
          {active.signed_url && active.media_kind === 'video' && <video className="story-viewer-media" src={active.signed_url} controls autoPlay playsInline />}
          {active.text_content && <p className="story-viewer-text">{active.text_content}</p>}
          {active.user_id === userId && <button type="button" className="button story-delete-button" onClick={() => void removeStory(active)}>Delete story</button>}
        </article>
      </div>}
    </section>
  )
}
