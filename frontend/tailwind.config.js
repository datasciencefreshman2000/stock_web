export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  future: {
    hoverOnlyWhenSupported: true,
  },
  theme: {
    extend: {
      colors: {
        surface: 'var(--vault-surface)',
        panel: 'var(--vault-panel)',
        line: 'var(--vault-line)',
      },
    },
  },
  plugins: [],
}
