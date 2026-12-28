declare module 'aes-js' {
  const aesjs: {
    padding: { pkcs7: { pad(value: Uint8Array): Uint8Array } };
    ModeOfOperation: { cbc: new (key: Uint8Array, iv: Uint8Array) => { encrypt(value: Uint8Array): Uint8Array } };
  };
  export default aesjs;
}
