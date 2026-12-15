// Vite's `?raw` suffix imports a file's text. The migration SQL is loaded this way in the
// Workers tests, where the file system is not available.
declare module "*?raw" {
  const text: string;
  export default text;
}
