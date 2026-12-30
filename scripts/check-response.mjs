// Print mode can combine narration and a tool result in the same response.
// Check an entire line independently of the transport and strict formatting.
export function checkResponse(reply,expected) {
  const text=typeof reply==='string'?reply.trim():'';
  const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const matched=!!expected&&lines.includes(expected)&&
    !lines.some(s=>s!==expected&&/^[+-]?\d+(?:\.\d+)?$/.test(s));
  return {matched,formatExact:!!expected&&text===expected};
}
