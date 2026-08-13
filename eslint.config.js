'use strict';

/**
 * Configuração do ESLint (flat config — ESLint 9+).
 *
 * O projeto tem dois ambientes distintos:
 *   - Processo principal do Electron / Node (main.js, preload.js, src/main, tools)
 *   - Renderer rodando no navegador (src/renderer) — tem window, document, etc.
 *
 * eslint-config-prettier entra por último para desligar regras de estilo
 * que conflitam com o Prettier (quem cuida de formatação é o Prettier).
 */

const js = require('@eslint/js');
const globals = require('globals');
const prettier = require('eslint-config-prettier');

module.exports = [
  // Ignorados globais
  {
    ignores: ['node_modules/**', 'dist/**', 'out/**', 'assets/**']
  },

  // Base recomendada
  js.configs.recommended,

  // Processo principal / Node (CommonJS)
  {
    files: [
      'main.js',
      'preload.js',
      'eslint.config.js',
      'src/main/**/*.js',
      'tools/**/*.js',
      'test/**/*.js'
    ],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
      globals: {
        ...globals.node
      }
    }
  },

  // Renderer (navegador)
  {
    files: ['src/renderer/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        api: 'readonly', // ponte exposta pelo preload (window.api)
        RFB: 'readonly' // noVNC, carregado globalmente
      }
    }
  },

  // Loader do noVNC é um ES module de verdade (usa import)
  {
    files: ['src/renderer/novnc-loader.js'],
    languageOptions: {
      sourceType: 'module'
    }
  },

  // Regras do projeto
  {
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: true }], // catch (_) {} proposital
      'no-console': 'off', // app desktop usa console/pino para logs
      eqeqeq: ['warn', 'smart'],
      'prefer-const': 'warn',
      'no-var': 'warn'
    }
  },

  // Desliga regras de estilo conflitantes com o Prettier (sempre por último)
  prettier
];
