// The only place @sentry/react is imported, with named re-exports. Vite rewrites a destructured dynamic
// import into a form Rollup cannot tree-shake, which kept replay, feedback and tracing in the chunk
// (about 487 KB). A static named import inside this lazily loaded module shakes them out.
export { init, captureException, breadcrumbsIntegration } from '@sentry/react';
