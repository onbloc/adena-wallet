export function arrayToHex(data: Uint8Array) {
  return Buffer.from(data).toString('hex');
}
