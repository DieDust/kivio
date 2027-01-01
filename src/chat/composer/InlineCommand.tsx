import { SkillIcon } from '../../settings/public/icons'

/** Keep the actual slash token visible in messages, drafts and queue previews. */
export function InlineCommand({ kind, token, name }: {
  kind: 'skill' | 'command'
  token: string
  name: string
}) {
  return (
    <span className="chat-inline-entity" data-entity-kind={kind} title={token}>
      {kind === 'skill' ? <>
        <SkillIcon size={14} strokeWidth={1.85} className="inline-block h-[0.95em] w-[0.95em]" />
        {'\u2060'}
        <span>{name}</span>
      </> : <span>{token}</span>}
    </span>
  )
}
