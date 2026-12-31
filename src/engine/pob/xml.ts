// A reader for the XML Path of Building writes, modelled on its own parser (runtime/lua/xml.lua, MIT licence, copyright (c) 2016
// David Gowor; see THIRD_PARTY_NOTICES.md). Like it, it needs no library. Unlike it, a file that stops part way through is refused.

export interface XmlNode {
  elem: string;
  attrib: Record<string, string>;
  children: Array<XmlNode | string>;
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", apos: "'", quot: '"' };
const decode = (text: string): string => text.replace(/&(\w+);/g, (_, name: string) => ENTITIES[name] ?? "");

function attributes(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of text.matchAll(/(\w+)=(["'])(.*?)\2/gs)) out[m[1]!] = decode(m[3]!);
  return out;
}

/** The text without its comments. An unclosed one takes the rest with it, and none is left, not even one pieced together by removing another. */
export function stripComments(text: string): string {
  let out = text;
  for (let start = out.indexOf("<!--"); start >= 0; ) {
    const end = out.indexOf("-->", start + 4);
    out = end < 0 ? out.slice(0, start) : out.slice(0, start) + out.slice(end + 3);
    // What stood before and after the comment may now read as a new one.
    start = out.indexOf("<!--", Math.max(0, start - 3));
  }
  return out;
}

/** The document's root element, or undefined when the text isn't a whole document (every element it opens must be closed). */
export function parseXml(text: string): XmlNode | undefined {
  const source = stripComments(text);
  const token = /([^<]*)<([?/]?)([\w:]+)([^>]*?)([?/]?)>/y;
  const top: XmlNode = { elem: "", attrib: {}, children: [] };
  const stack = [top];
  let end = 0;
  for (let m = token.exec(source); m; m = token.exec(source)) {
    end = token.lastIndex;
    const [, content, open, elem, attrs, close] = m as unknown as [string, string, string, string, string, string];
    const parent = stack[stack.length - 1]!;
    if (content.trim()) parent.children.push(decode(content.trim()));
    if (open === "?" || close === "?") continue;
    if (close === "/") parent.children.push({ elem, attrib: attributes(attrs), children: [] });
    else if (open === "") {
      const node: XmlNode = { elem, attrib: attributes(attrs), children: [] };
      parent.children.push(node);
      stack.push(node);
    } else {
      if (stack.length === 1 || parent.elem !== elem) return undefined;
      stack.pop();
    }
  }
  if (stack.length !== 1 || source.slice(end).trim()) return undefined;
  return top.children.find((c): c is XmlNode => typeof c !== "string");
}

export const elements = (node: XmlNode | undefined, name?: string): XmlNode[] => (node?.children ?? []).filter((c): c is XmlNode => typeof c !== "string" && (!name || c.elem === name));
export const element = (node: XmlNode | undefined, name: string): XmlNode | undefined => elements(node, name)[0];

export const textOf = (node: XmlNode): string => node.children.filter((c): c is string => typeof c === "string").join("\n");

const encode = (text: string): string => text.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

/** The element as XML text again, for showing a section as PoB saved it. */
export function composeXml(node: XmlNode, depth = 0): string {
  const pad = " ".repeat(depth);
  const attrs = Object.entries(node.attrib).map(([k, v]) => ` ${k}="${encode(v)}"`).join("");
  if (!node.children.length) return `${pad}<${node.elem}${attrs}/>`;
  const inner = node.children.map((c) => (typeof c === "string" ? encode(c) : composeXml(c, depth + 1)));
  return `${pad}<${node.elem}${attrs}>\n${inner.join("\n")}\n${pad}</${node.elem}>`;
}
