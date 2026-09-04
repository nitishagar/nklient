module.exports = {
  env: {
    node: true,
    es2021: true,
    mocha: true
  },
  extends: [
    'standard'
  ],
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module'
  },
  rules: {
    'space-before-function-paren': ['error', {
      anonymous: 'always',
      named: 'never',
      asyncArrow: 'always'
    }],
    'comma-dangle': ['error', 'never'],
    semi: ['error', 'always'],
    indent: ['error', 2],
    'no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    'no-console': 'off',
    'prefer-const': 'error',
    'no-var': 'error',
    'arrow-parens': ['error', 'as-needed'],
    'object-curly-spacing': ['error', 'always'],
    'array-bracket-spacing': ['error', 'never'],
    'template-curly-spacing': ['error', 'never'],
    quotes: ['error', 'single', { avoidEscape: true }],
    'no-trailing-spaces': 'error',
    'eol-last': ['error', 'always'],
    'max-len': ['error', { code: 120, ignoreComments: true, ignoreStrings: true }],
    'no-multiple-empty-lines': ['error', { max: 1, maxEOF: 0 }]
  },
  overrides: [
    {
      files: ['src/**/*.ts'],
      parser: '@typescript-eslint/parser',
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module'
      },
      plugins: ['@typescript-eslint'],
      rules: {
        // The codebase uses `any` pervasively for headers/bodies; tsc strict
        // remains the type authority for src.
        '@typescript-eslint/no-explicit-any': 'off',
        // tsc (strict) is the authority for types and Node globals in TS.
        'no-undef': 'off',
        'no-unused-vars': 'off',
        '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
        'no-redeclare': 'off',
        '@typescript-eslint/no-redeclare': 'error'
      }
    }
  ]
};
