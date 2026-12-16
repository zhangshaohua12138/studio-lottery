import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// base 用相对路径：部署在 /lottery/ 等任意子路径下都能打开；
// 前端路由走 hash，API 走相对路径，不依赖域名根目录。
export default defineConfig({
  base: './',
  plugins: [vue()],
  server: {
    port: 5177,
    proxy: { '/api': 'http://127.0.0.1:8107' },
  },
})
