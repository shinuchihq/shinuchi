// Turns one page into another in place (Writer and CMS tab, Design screen), so a preview never goes
// blank between two drawings: what both have stays, pictures above all.

/** Whether `was` can become `is` with new attributes and children. */
const alike = (was: Node, is: Node): boolean =>
  was.nodeType === is.nodeType &&
  was.nodeName === is.nodeName &&
  // A picture shows its old file until the new one is there, so another picture is another element.
  (was.nodeName !== 'IMG' ||
    (was as Element).getAttribute('src') === (is as Element).getAttribute('src'));

function attributes(was: Element, is: Element): void {
  for (const { name } of [...was.attributes]) if (!is.hasAttribute(name)) was.removeAttribute(name);
  for (const { name, value } of [...is.attributes])
    if (was.getAttribute(name) !== value) was.setAttribute(name, value);
}

/** Gives `was` the children of `is`, which is used up. */
export function morphChildren(was: Element, is: Element): void {
  const now = [...is.childNodes];
  now.forEach((node, at) => {
    const old = was.childNodes[at];
    if (old === undefined) was.append(node);
    else if (!alike(old, node)) {
      // Moving a picture to its new place keeps it on the screen.
      const same = [...was.childNodes].slice(at + 1).find((later) => alike(later, node));
      if (same !== undefined && node.nodeName === 'IMG') {
        was.insertBefore(same, old);
        attributes(same as Element, node as Element);
      } else old.replaceWith(node);
    } else if (old.nodeType === 1) {
      attributes(old as Element, node as Element);
      morphChildren(old as Element, node as Element);
    } else if (old.nodeValue !== node.nodeValue) old.nodeValue = node.nodeValue;
  });
  while (was.childNodes.length > now.length) was.lastChild?.remove();
}
