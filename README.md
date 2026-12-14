# 抽奖摇号器

现场抽奖与摇号：导入名单，设好奖项，一轮一轮抽或一次抽完，结果可核对、可导出、可打印。
纯前端、零依赖，名单与中奖记录默认存到工作室的统一后端，连不上时才留在本机浏览器。

- 官网入口：<https://studio.jevious.top/>
- 在线使用：<https://zhangshaohua12138.github.io/studio-lottery/>
- 演示数据，不采集任何个人信息

## 功能

- **名单**：一行一人，支持「姓名,单位」两列（英文/中文逗号、制表符都认），也可导入 CSV（自动识别表头、UTF-8/GBK）。重名按第一次出现的一条计算。
- **排除名单**：工作人员、已中奖者写进排除区，不参与抽取，也不占名额。
- **多奖项**：奖项 + 数量，顺序即抽取顺序；抽满自动进入下一奖项。
- **两种抽取方式**：按奖项逐个抽（每次一人，可中途停下）／一次性抽完（剩余名额连续抽完，过程中按按钮可停）。
- **不重复中奖**：抽中即出池。
- **算法留痕**：每次抽取用 `crypto.getRandomValues` 取 32 位种子，记录种子、时间戳与当时池内人数，可按 `种子 % 池内人数` 复核；页面内「抽取记录」可逐条查看。
- **结果**：中奖名单按奖项分组显示姓名 + 单位；导出 CSV（奖项、序号、姓名、单位、时间、种子）；打印中奖名单表。
- **持久化**：名单、排除名单、奖项、中奖结果默认存服务器（连不上时存 `localStorage`，`studio-lottery-*`），刷新不丢；可「清空结果 / 恢复演示名单」。
- **动画**：滚动用 `requestAnimationFrame` 驱动，不叠加定时器，掉帧也不会滚动加速。
- **手机 / 打印 / 离线**：页面自适应，打印只出名单表；带 `manifest.json` 与 `sw.js`，装到桌面后可离线使用。

## 使用场景

年会抽奖、会议摇号（分房、分组、派车）、活动兑奖、任务名额分配等需要「当着大家的面抽、事后能对账」的场合。

## 技术

- 单个 `index.html` + `assets/tool-lottery.js`，共享 `assets/style.css`、`assets/tool.css`、`assets/main.js`（只读复用：主题、进度条、CSV 导入、打印入口）。
- 数据层独立成 `assets/store-lottery.js`，业务代码不直接碰 `localStorage`。
- 无构建、无依赖、无 CDN，不含外部字体与音频。
- 打印用 `@media print` 只保留 `.sheet` 纸张区。

## 数据层（本地 / 多设备共用）

`assets/store-lottery.js` 暴露 `window.LotteryStore`，方法一律返回 Promise：

| 方法 | 说明 |
|---|---|
| `get(key)` / `set(key, value)` | 名单、排除名单、奖项、抽取方式等配置 |
| `list(collection)` | 读记录集合，如 `list('winners')` |
| `push(collection, item)` | 追加一条记录（自动补 `id`、`createdAt`），如 `push('winners', {prize,name,dept,ts,seed,poolSize,seq})` |
| `remove(collection, id)` / `clear(collection)` | 删单条 / 清空集合（DELETE 都带 `?session=`，只动当前场次） |

两种实现，用 `window.STUDIO_STORE_MODE` 或 `?store=` 切换（**默认 `remote`**，连不上自动降级 `local`；`?store=local` 强制纯本地）：

- `local`：`localStorage`，键按场次分：`studio-lottery-<场次>:c:winners` 存记录、`studio-lottery-<场次>:s:prizes` 存奖项（场次默认 `sYYYYMMDD`）。
- `remote`：`fetch(`${window.STUDIO_API || 'https://studio.jevious.top/api'}/lottery/...`)`，每个请求都带 `session=<场次>`（默认 `sYYYYMMDD`，可用 `?session=` 覆盖）
  - `GET  /lottery/state?key=<key>&session=<sid>` → `{ value }`
  - `PUT  /lottery/state` body `{ key, value, session }`
  - `GET  /lottery/items?collection=winners&session=<sid>` → `{ items: [...] }`
  - `POST /lottery/items` body `{ collection, session, item }`
  - `DELETE /lottery/items/<id>?session=<sid>`
  - `DELETE /lottery/items?collection=winners&session=<sid>`（整集合清空）

`window.STUDIO_API` 必须写绝对地址 `https://studio.jevious.top/api`（`index.html` 已写死）：页面部署在 github.io 等非同源域名时，相对 `/api` 会请求到页面自己的域名并 404，数据层会一直降级本地、多设备共享不成立。要临时换后端用 `?api=https://…/api`。

remote 请求失败（**超时 3500ms** / 非 2xx）会自动回退 local，界面上那枚小标签会从「已连接」变成「本地模式（离线）」；中奖名单始终从 `list('winners')` 渲染，切回页面时自动拉一次最新记录，所以多台设备各抽各的也能汇总核对。

> 注意：remote 模式下每次抽取都会 `POST` 一条记录，多人同时抽时由服务端分配 `id`；本地缓存保留一份，断网也能继续抽并事后补传（后续版本）。

## 本地运行

直接双击 `index.html` 即可（离线功能除外），或用静态服务：

```bash
cd studio-lottery
python -m http.server 8000
```

打开 <http://localhost:8000/>。Service Worker 需要 http(s)，`file://` 下会自动跳过注册。

## 部署

GitHub Pages：`main` 分支根目录，推送即自动更新。资源带 `?v=20261214n` 版本号，改样式/脚本后同步改这个版本号（`index.html` 内所有资源）和 `sw.js` 里的 `CACHE` 名 / `V` 即可让老访客拿到新版。

## 更新日志

### 2026-12-15

- **R-1（清空奖项语义）**：点「清空奖项」后刷新不再冒回默认三项——启动时只看奖项是否存过（`Array.isArray`），`null`（从没设过）才用默认，`[]` 就是真空。首次打开仍是默认三项。
- **DEF-1（三套序号）**：纸面、CSV、「抽取记录」三处的「序号」统一为记录自带的留痕序号 `seq`，同一个人在三处读同一个号；奖项分组的视觉保留但不重新编号，删掉某个奖项后仍对得上。排序统一以抽取时间为主序（`seq` 并列时按 `seq`、姓名兜底）。
- 纸面页脚加注「序号为系统留痕序号……多设备同时抽取时可能并列，排序以抽取时间为准」（KNOWN-1：`seq` 并发重号的根因在服务端，本版接受）。CSV 表头保持不变。
- 资源版本号 `20261214n`（`index.html` 6 处、`sw.js` 的 `CACHE`/`V`、本文件同步）。

### 2026-12-14

- 名单支持「姓名,单位」，结果展示单位；新增排除名单。
- 新增多轮次：按奖项逐个抽 / 一次性抽完。
- 每次抽取记录随机种子与时间戳，页面内可展开核对；CSV 增加单位与种子列。
- 滚动动画改用 `requestAnimationFrame`，可中途停下。
- 新增数据层 `assets/store-lottery.js`（local / remote 双实现，失败自动回退），中奖记录统一从 `store.list('winners')` 渲染。
- 新增 localStorage 持久化、使用说明折叠区、打印用中奖名单表。
- 新增 `manifest.json`、`sw.js` 离线缓存，资源版本号统一为 `20261214a`。
- 视觉统一到暖白 / 墨 / 陶土橙编辑风。

### 2026-12-09

- 初始版本：名单去重、多奖项滚动抽取、CSV 导出。
