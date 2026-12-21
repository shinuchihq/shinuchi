// A small well-formedness check for the feed, so shinuchi check needs no XML library: balanced tags,
// one root, quoted attributes and known entities.
const ENTITY = /^&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/;

export function xmlProblems(xml: string): string[] {
  const stack: string[] = [];
  let roots = 0;
  let i = 0;
  const lineAt = (at: number) => xml.slice(0, at).split('\n').length;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    const text = xml.slice(i, lt === -1 ? xml.length : lt);
    for (let a = text.indexOf('&'); a !== -1; a = text.indexOf('&', a + 1)) {
      if (!ENTITY.test(text.slice(a))) return [`a bare & on line ${String(lineAt(i + a))}`];
    }
    if (lt === -1) break;
    if (xml.startsWith('<?', lt)) i = xml.indexOf('?>', lt) + 2;
    else if (xml.startsWith('<!--', lt)) i = xml.indexOf('-->', lt) + 3;
    else if (xml.startsWith('<![CDATA[', lt)) i = xml.indexOf(']]>', lt) + 3;
    else if (xml.startsWith('<!', lt)) i = xml.indexOf('>', lt) + 1;
    else {
      const end = xml.indexOf('>', lt);
      if (end === -1) return [`an unclosed tag on line ${String(lineAt(lt))}`];
      const tag = xml.slice(lt + 1, end);
      if (tag.startsWith('/')) {
        const name = tag.slice(1).trim();
        if (stack.pop() !== name)
          return [`</${name}> on line ${String(lineAt(lt))} closes the wrong element`];
      } else {
        const selfClosing = tag.endsWith('/');
        const body = selfClosing ? tag.slice(0, -1) : tag;
        const name = /^[A-Za-z_][\w:.-]*/.exec(body)?.[0];
        if (name === undefined) return [`a malformed tag on line ${String(lineAt(lt))}`];
        const attributes = body.slice(name.length).trim();
        if (
          attributes !== '' &&
          !/^([\w:.-]+="[^"<]*"\s*|[\w:.-]+='[^'<]*'\s*)+$/.test(attributes)
        ) {
          return [`a malformed attribute in <${name}> on line ${String(lineAt(lt))}`];
        }
        if (stack.length === 0) roots += 1;
        if (!selfClosing) stack.push(name);
      }
      i = end + 1;
    }
    if (i <= lt) return [`an unclosed section on line ${String(lineAt(lt))}`];
  }
  if (stack.length > 0) return [`<${stack.at(-1) ?? ''}> is never closed`];
  if (roots !== 1) return [`${String(roots)} root elements, where XML allows one`];
  return [];
}
