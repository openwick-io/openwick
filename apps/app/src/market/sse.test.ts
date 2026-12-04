import { describe, expect, it } from 'vitest';
import { SseParser, readSse } from './sse';

describe('SseParser', () => {
  it('parses a basic event with LF', () => {
    const p = new SseParser();
    expect(p.push('event: signal\ndata: {"a":1}\n\n')).toEqual([
      { event: 'signal', data: '{"a":1}' },
    ]);
  });
  it('defaults event to message and joins multi-line data', () => {
    const p = new SseParser();
    expect(p.push('data: a\ndata: b\ndata\n\n')).toEqual([{ event: 'message', data: 'a\nb\n' }]);
  });
  it('ignores comments and empty blocks', () => {
    const p = new SseParser();
    expect(p.push(': ping\n\n: ping\n\n')).toEqual([]);
    expect(p.push('event: x\n\n')).toEqual([]);
    // event name does not leak into the next message
    expect(p.push('data: y\n\n')).toEqual([{ event: 'message', data: 'y' }]);
  });
  it('handles CR and CRLF line endings', () => {
    expect(new SseParser().push('data: a\r\rdata: b\r\n\r\n')).toEqual([
      { event: 'message', data: 'a' },
      { event: 'message', data: 'b' },
    ]);
  });
  it('handles chunk boundaries anywhere, including mid-CRLF', () => {
    const text = 'id: 7\r\nevent: signal\r\ndata: {"x":\r\ndata: 2}\r\n\r\n: ping\r\n\r\n';
    for (let cut = 0; cut <= text.length; cut++) {
      const p = new SseParser();
      const out = [...p.push(text.slice(0, cut)), ...p.push(text.slice(cut))];
      expect(out).toEqual([{ event: 'signal', data: '{"x":\n2}', id: '7' }]);
    }
    const p = new SseParser();
    const out = [...text].flatMap((ch) => p.push(ch));
    expect(out).toHaveLength(1);
  });
  it('strips only one leading space and keeps colons in values', () => {
    expect(new SseParser().push('data:  a:b\n\n')).toEqual([{ event: 'message', data: ' a:b' }]);
  });
  it('keeps the last id for following events', () => {
    const p = new SseParser();
    const out = p.push('id: 1\ndata: a\n\ndata: b\n\n');
    expect(out.map((m) => m.id)).toEqual(['1', '1']);
  });
});

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}

describe('readSse', () => {
  it('decodes split UTF-8 and dispatches events', async () => {
    const bytes = new TextEncoder().encode('data: €uro\n\n');
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice(0, 7)); // splits the 3-byte euro sign
        c.enqueue(bytes.slice(7));
        c.close();
      },
    });
    const got: string[] = [];
    await readSse(body, (m) => got.push(m.data));
    expect(got).toEqual(['€uro']);
  });
  it('reads multiple chunks', async () => {
    const got: string[] = [];
    await readSse(streamOf(['data: 1\n', '\ndata: 2\n\n']), (m) => got.push(m.data));
    expect(got).toEqual(['1', '2']);
  });
});
