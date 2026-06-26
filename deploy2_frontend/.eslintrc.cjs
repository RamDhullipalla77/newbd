module.exports = {
  root: true,
  extends: ['expo'],
  overrides: [
    {
      files: ['*.config.js', 'metro.config.js', 'babel.config.js'],
      env: { node: true },
    },
  ],
};

