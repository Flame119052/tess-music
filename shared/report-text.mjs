// Strip invisible terminal controls while preserving tabs and line feeds in report bodies.
const INVISIBLE = /[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f-\u009f\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180d\u3164\ufe00-\ufe0f\uffa0\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu;

export const stripInvisible = (text) => String(text ?? '').replace(INVISIBLE, '');
