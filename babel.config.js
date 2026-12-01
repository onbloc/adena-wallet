// Jest only: strips TypeScript and turns ESM (ours and ESM-only packages) into CommonJS.
module.exports = {
  presets: [['@babel/preset-env', { targets: { node: 'current' } }], '@babel/preset-typescript'],
};
