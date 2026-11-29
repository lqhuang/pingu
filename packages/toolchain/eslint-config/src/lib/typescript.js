/** @import { ConfigWithExtends } from '@eslint/config-helpers' */

import perfectionist from 'eslint-plugin-perfectionist'
import unicorn from 'eslint-plugin-unicorn'
import tseslint from 'typescript-eslint'

/**
 * Creates the shared type-checked TypeScript ESLint configuration.
 *
 * @param { ConfigWithExtends } options
 * @returns { ConfigWithExtends }
 */
export function withTypeScriptBase(options = {}) {
  const { plugins, rules, extends: extendsOption, ...overrides } = options
  return {
    files: [tseslint.globs.ts],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parser: tseslint.parser,
      parserOptions: {
        ecmaFeatures: { jsx: true },
        projectService: {
          // allowDefaultProject: ['eslint.config.js'],
          defaultProject: 'tsconfig.json',
        },
        tsconfigRootDir: process.cwd(),
      },
    },
    plugins: {
      '@typescript-eslint': tseslint.plugin,
      perfectionist,
      unicorn,
      ...plugins,
    },
    extends: [
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked,
      ...(extendsOption ?? []),
    ],
    rules: {
      '@typescript-eslint/consistent-type-imports': [
        'error',
        {
          disallowTypeAnnotations: true,
          fixStyle: 'separate-type-imports',
          prefer: 'type-imports',
        },
      ],
      '@typescript-eslint/consistent-type-exports': [
        'error',
        { fixMixedExportsWithInlineTypeSpecifier: true },
      ],

      '@typescript-eslint/consistent-type-definitions': 'warn',

      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: true },
      ],

      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-restricted-types': [
        'error',
        {
          types: {
            FC: {
              message:
                'Avoid `React.FC`. Use explicit prop types and return values instead.',
            },
          },
        },
      ],

      // FIXME: temporarily disabled for refactoring / optimization
      '@typescript-eslint/require-await': 'warn',
      '@typescript-eslint/no-misused-promises': 'warn',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-unused-expressions': 'off',

      // Spread any additional rules provided in the options
      ...rules,
    },
    // Spread any additional overrides provided in the options
    ...overrides,
  }
}
