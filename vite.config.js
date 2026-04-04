export default {
  build: {
    rollupOptions: {
      external: ['three', /^three\//]
    }
  }
};
