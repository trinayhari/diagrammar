/**
 * The few web-platform APIs core uses, which browsers and Node (18+) both have. Core compiles with no DOM
 * and no Node types (tsconfig.json), so anything else, such as `fs`, `Buffer` or `document`, fails to
 * typecheck here. Add an API only if it exists in both.
 */

declare class TextEncoder {
  encode(input?: string): Uint8Array;
}

declare class TextDecoder {
  constructor(label?: string, options?: { fatal?: boolean });
  decode(input?: ArrayBufferView | ArrayBuffer, options?: { stream?: boolean }): string;
}

declare function btoa(data: string): string;
declare function atob(data: string): string;
