/**
 * A small DER (ASN.1) reader: just enough to read the Android key attestation extension of a
 * certificate. No dependencies; unit-tested. Every read is bounds-checked and throws on bad data.
 */
export interface DerNode {
  /** 0 universal · 1 application · 2 context-specific · 3 private */
  cls: number;
  constructed: boolean;
  tag: number;
  /** The contents */
  value: Buffer;
}

export function readDer(buf: Buffer, offset = 0): { node: DerNode; next: number } {
  let i = offset;
  const byte = () => {
    if (i >= buf.length) throw new Error("DER: unexpected end");
    return buf[i++]!;
  };
  const first = byte();
  const cls = first >> 6;
  const constructed = (first & 0x20) !== 0;
  let tag = first & 0x1f;
  if (tag === 0x1f) {
    // High tag number (e.g. [709] in the attestation): base-128 digits.
    tag = 0;
    for (let n = 0; ; n++) {
      if (n >= 4) throw new Error("DER: tag too long");
      const b = byte();
      tag = tag * 128 + (b & 0x7f);
      if (!(b & 0x80)) break;
    }
  }
  let length = byte();
  if (length & 0x80) {
    const n = length & 0x7f;
    if (n === 0 || n > 4) throw new Error("DER: bad length");
    length = 0;
    for (let k = 0; k < n; k++) length = length * 256 + byte();
  }
  if (i + length > buf.length) throw new Error("DER: length past the end");
  return { node: { cls, constructed, tag, value: buf.subarray(i, i + length) }, next: i + length };
}

/** The elements inside a SEQUENCE, SET or explicit tag. */
export function derChildren(node: DerNode): DerNode[] {
  const out: DerNode[] = [];
  for (let i = 0; i < node.value.length; ) {
    const { node: child, next } = readDer(node.value, i);
    out.push(child);
    i = next;
  }
  return out;
}

/** A small non-negative INTEGER or ENUMERATED. */
export function derInt(node: DerNode): number {
  if (!node.value.length || node.value.length > 6) throw new Error("DER: integer size");
  let n = 0;
  for (const b of node.value) n = n * 256 + b;
  return n;
}

export function derOid(node: DerNode): string {
  const v = node.value;
  if (!v.length) throw new Error("DER: empty OID");
  const parts = [Math.floor(v[0]! / 40), v[0]! % 40];
  let n = 0;
  for (let i = 1; i < v.length; i++) {
    n = n * 128 + (v[i]! & 0x7f);
    if (!(v[i]! & 0x80)) {
      parts.push(n);
      n = 0;
    }
  }
  return parts.join(".");
}

/** The context-specific [tag] inside an attestation AuthorizationList (explicitly tagged), or null. */
export function derTagged(list: DerNode, tag: number): DerNode | null {
  const field = derChildren(list).find((c) => c.cls === 2 && c.tag === tag);
  return field ? (derChildren(field)[0] ?? null) : null;
}
