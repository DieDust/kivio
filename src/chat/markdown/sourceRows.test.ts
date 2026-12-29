import { describe, expect, it } from 'vitest'
import { answerSources, sourceRows } from './sourceRows'
import type { CitationView } from './citationModel'
import type { ToolCallRecord } from '../types'

function tool(path: string, status: ToolCallRecord['status'] = 'completed', name = 'read'): ToolCallRecord {
  return { id: path, name, status, arguments: JSON.stringify({ path }) }
}

describe('answer sources', () => {
  it('distinguishes files actually read from links and inline mentions, preserving line numbers', () => {
    const rows = sourceRows({
      text: '[指南](file:///C:/Mods/使用说明.txt#L9) 和 `meta.ini`、[整合包](<Docs/注意事项 (1).docx>)。',
      toolCalls: [tool('C:\\Mods\\使用说明.txt'), tool('c:/mods/使用说明.txt'), tool('src/main.ts', 'success', 'read_file')],
    })
    expect(rows).toMatchObject([
      { kind: 'file', read: true, target: { name: '使用说明.txt', line: 9 } },
      { kind: 'file', read: false, target: { name: 'meta.ini' } },
      { kind: 'file', read: false, target: { name: '注意事项 (1).docx' } },
      { kind: 'file', read: true, target: { name: 'main.ts' } },
    ])
  })
  it('keeps identical names in different folders and ignores unsuccessful, non-read and tool lookup records', () => {
    const rows = sourceRows({ toolCalls: [
      tool('a/rules.md'), tool('b/rules.md'), tool('tool://read_file'), tool('skip.md', 'running'),
      tool('no.txt', 'cancelled'), tool('fail.txt', 'error'), tool('x.zip', 'completed', 'write_file'),
      tool('log.txt', 'completed', 'bash'), { ...tool('private.txt'), sensitive: true }, tool('dir/'), tool('file://remote/private.txt'),
    ] })
    expect(rows.map(row => row.key)).toEqual(['a/rules.md', 'b/rules.md'])
  })
  it('merges numbered sources, plain Markdown links and reference links without inventing source numbers', () => {
    const citations = new Map<number, CitationView>([2, 4].map(n => [n, { kind: 'web', n,
      host: 'example.org', url: 'https://example.org/', title: 'Primary' }]))
    const rows = sourceRows({ citations, toolCalls: [],
      text: '[4] [2] [Guide](https://example.org) [文档][ref]\n\n[ref]: https://docs.example.org/intro' })
    expect(rows).toMatchObject([
      { kind: 'citation', numbers: [4, 2], hit: { title: 'Primary' } },
      { kind: 'citation', numbers: [], hit: { title: '文档' } },
    ])
  })
  it('renumbers sparse and repeated markers without replacing the original source keys', () => {
    const citations = new Map<number, CitationView>([2, 4, 7, 8].map(n => [n, { kind: 'web', n,
      host: 'example.org', url: 'https://example.org/' + (n === 7 ? 4 : n), title: 'Page ' + n }]))
    const display = answerSources({ text: '[4] [2] [7] [4]', toolCalls: [], citations })
    expect(display.rows).toHaveLength(2)
    expect(display.citations.get(4)).toMatchObject({ n: 1, url: 'https://example.org/4' })
    expect(display.citations.get(2)).toMatchObject({ n: 2, url: 'https://example.org/2' })
    expect(display.citations.get(7)?.n).toBe(1)
    expect(display.citations.has(8)).toBe(false)
    expect(citations.get(4)?.n).toBe(4)
  })
  it.each(['参考：', '**Sources:** ', '参考来源：', 'References: '])('keeps %s links in the list without repeating a closing source paragraph', label => {
    const citations = new Map<number, CitationView>([2, 4, 9].map(n => [n, { kind: 'web', n,
      host: 'example.org', url: 'https://example.org/' + n, title: 'Page ' + n }]))
    const original = 'Check [4].\n\n' + label + '[2] PRP Nexus、[4] SlashKeys、[9] r/FalloutMods「Crash」 。'
    const display = answerSources({ text: original, toolCalls: [], citations })
    expect(display.text).toBe('Check [4].')
    expect(display.rows.map(item => item.key)).toEqual([4, 2, 9].map(n => 'https://example.org/' + n))
    expect(display.citations.get(4)?.n).toBe(1)
    expect(display.citations.get(9)?.n).toBe(3)
  })
  it('consolidates a trailing Markdown list of links while retaining the linked pages', () => {
    const text = 'Text.\n\n### 参考来源\n\n- [One](https://example.org/1)\n- [Two](https://example.org/2)'
    const display = answerSources({ text, toolCalls: [] })
    expect(display.text).toBe('Text.')
    expect(display.rows).toHaveLength(2)
  })
  it.each([
    '参考：[2] Guide、[99] Unknown',
    '参考：[2] 用法见附录。请检查本地版本。',
    '参考：[2] 说明 [4] 文档。另有正文。',
    '参考：使用说明文档',
    '参考：[2] Guide\n\nMore text.',
    '### Sources\n- [One](https://example.org)\n- Keep this sentence.',
    '### Sources\n- [One](javascript:unsafe)',
    '~~~md\n参考：[2] Guide、[4] Docs\n~~~',
    '> 参考：[2] Guide、[4] Docs',
    'Sources: `[2]` [4]',
  ])('preserves code, quotes, prose and incomplete sources (%s)', suffix => {
    const citations = new Map<number, CitationView>([2, 4].map(n => [n, { kind: 'web', n,
      host: 'example.org', url: 'https://example.org/' + n, title: 'Page ' + n }]))
    const text = 'Answer [2].\n\n' + suffix
    expect(answerSources({ text, citations, toolCalls: [] }).text).toBe(text)
  })

  it('excludes fenced examples, anchors, images and non-document protocols', () => {
    expect(sourceRows({ toolCalls: [], text: [
      '[目录](#manual.md) [x](javascript:alert) [remote](file://evil/m.txt) ![x](pic.png)',
      '```md', '[示例](note.txt) [code](https://example.org) `book.md`', '```',
    ].join('\n') })).toHaveLength(0)
  })

  it('decodes file:// URLs once and preserves literal percent sequences in raw OS paths', () => {
    const rows = sourceRows({
      text: '[encoded](file:///C:/dir/a%3Fb%2520c.txt#L12) and `100%20inline.txt`',
      toolCalls: [tool('C:\\reports\\100%20done.txt')],
    })
    expect(rows).toMatchObject([
      { kind: 'file', target: { path: 'C:/dir/a?b%20c.txt', name: 'a?b%20c.txt', line: 12 } },
      { kind: 'file', target: { path: '100%20inline.txt', name: '100%20inline.txt' } },
      { kind: 'file', read: true, target: { path: 'C:\\reports\\100%20done.txt', name: '100%20done.txt' } },
    ])
  })
})
