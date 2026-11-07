module.exports = {
  extends: ['../../.eslintrc.cjs', 'plugin:react/recommended', 'plugin:react-hooks/recommended'],
  settings: { react: { version: 'detect' } },
  env: { browser: true },
  parserOptions: { project: ['./tsconfig.json'], tsconfigRootDir: __dirname },
  rules: {
    'react/react-in-jsx-scope': 'off',
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error',
    '@typescript-eslint/await-thenable': 'error',
  },
};
