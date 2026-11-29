import { mergeConfig } from 'vite'
import base from '../vite.config'

// The e2e dev server: no HMR and no file watching, so edits made in the working tree while
// a (long) run is in progress cannot hot-swap modules under the test or reload the page.
export default mergeConfig(base, { server: { hmr: false, watch: null } })
