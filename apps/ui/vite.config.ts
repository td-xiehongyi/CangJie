import {defineConfig} from 'vite';

export default defineConfig({
  build: {
    rolldownOptions: {
      onwarn(warning, warn) {
        // The workbench has no server-component boundary. Client directives in third-party UI packages are redundant.
        if (warning.code === 'MODULE_LEVEL_DIRECTIVE' && warning.message.includes('use client') && warning.id?.includes('node_modules')) return;
        warn(warning);
      },
      output: {
        codeSplitting: {
          groups: [{name:'react',test:/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/}]
        }
      }
    }
  }
});
