# 现场抽奖（studio-lottery-vue）

抽奖摇号 + 幸运大转盘 + 刮刮卡**三合一**独立管理端：Vue 3 + Element Plus 管理端 +
大屏页 + 手机刮卡页 + Node 原生 http 零依赖后端。同一场活动三种玩法可选，
**全部随机判定在服务端**（crypto 随机），前端只做动画展示。
视觉与「会议物料 / 扫码签到 / 值班排班」一致（网关控制台风登录页只输密钥、
亮蓝顶栏 + 白色左菜单选中蓝药丸 + 浅蓝渐变粉彩卡片），密钥由服务端校验，前端包不含密钥。

## 功能

- **管理端**：密钥登录（服务端签发会话令牌，默认保留 7 天）；抽奖活动新建 / 编辑 / 开启关闭 / 删除；
  活动设置：允许重复中奖开关、刮卡每人限次、刮卡中奖率。
- **参与名单**：粘贴导入（姓名 / 单位 / 手机号，单位与手机号可空，支持 Excel 三列粘贴），
  自动去重（有手机号按手机号、无手机号按姓名+单位），错误行报告，搜索 / 移除 / 清空，
  名单标注「已中奖 / 奖池中」。
- **奖品设置**：名称、等级、数量、转盘权重（默认等于数量，数量越多概率越大）；
  可加「谢谢参与」作为转盘落空扇区（不计中奖、不扣数量）。
- **三种玩法**（同一活动，管理端「开始抽奖」页签切换，大屏页同样可操作）：
  1. **摇号 / 滚动抽奖**：大屏滚动名单，点「停」由服务端抽出中奖者；
     可设一次抽 N 人，中奖者默认自动移出奖池（活动设置可改为允许重复中奖）。
  2. **幸运大转盘**：Canvas 转盘，扇区按奖品权重分配角度与概率；
     为指定参与者转，服务端先判定结果，动画再转到对应扇区停下。
  3. **刮刮卡**：手机扫码进入刮卡页，填姓名/手机号后 Canvas 刮涂层开奖；
     结果**服务端开卡时预先判定并封存**（不下发前端），刮开过半揭晓，防作弊；
     每人限刮次数按手机号（无则姓名）服务端计数；也可大屏 / 管理端点击翻卡。
- **中奖记录**：列表、按奖项 / 玩法 / 关键词筛选、按奖项统计（共多少 / 已抽 / 剩余）、
  导出 CSV、删除单条（释放名额）、**清空重抽**（记录 + 刮卡次数一并重置）。
- **大屏页**：免登录 token 链接（`#/screen/:token`，短链 `/screen/:token`），
  深色喜庆大字：摇号滚动、转盘动画、翻卡、中奖名单墙，5 秒自动刷新统计。
- **手机刮卡页**：免登录 token 链接（`#/scratch/:token`），二维码在活动概览下载 / 打印。
  大屏与刮卡共用活动 token，泄露时在概览「更换链接」使旧码失效。
- **后端**：Node 原生 http，零第三方依赖；JSON 文件持久化（原子写 + 备份轮转 + 损坏恢复）；
  管理 API 鉴权、输入校验、限流（登录 10 次/5 分钟/IP、抽奖 120 次/分钟/IP、刮卡 60 次/分钟/IP）；
  同时托管前端 `dist/` 静态文件，SPA fallback。

## 本地运行

```bash
npm install
npm run build
ACCESS_KEY=<管理员密钥> npm start        # 默认 http://127.0.0.1:8107/
npm run test:smoke                      # 自测：登录/建活动/导入/三种玩法/记录/导出/大屏/静态资源
```

开发模式（前端热更新，接口代理到 8107）：

```bash
ACCESS_KEY=<管理员密钥> npm run dev:server   # 终端 1：后端
npm run dev                                  # 终端 2：前端 http://127.0.0.1:5177/
```

> 未设置 `ACCESS_KEY` 时服务端随机生成密钥并打印到日志（重启即变），仅适合临时试用；
> 正式部署必须注入固定密钥。密钥不要写进代码、不要提交到仓库。

## 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `8107` | 监听端口 |
| `HOST` | `127.0.0.1` | 监听地址；反代场景保持本机即可 |
| `ACCESS_KEY` | 随机生成并打印 | 管理密钥（服务端校验，勿硬编码） |
| `DATA_FILE` | `<项目根>/data/db.json` | JSON 数据文件路径 |
| `BASE_PATH` | 空 | 部署子路径，如 `/lottery`。反代已剥前缀时可不设；设了则带不带前缀都能访问 |
| `SESSION_DAYS` | `7` | 登录会话有效天数 |

## 部署（服务器，子路径反代）

目标形态：`https://studio.jevious.top/lottery/` 反代到本机 8107。
前端 hash 路由、API 相对路径、静态资源相对 base（Vite `base: './'`），子路径部署无需改构建配置。

1. 代码放 `/opt/studio-lottery`，构建：

```bash
cd /opt/studio-lottery && npm install && npm run build
sudo mkdir -p /var/lib/studio-lottery
```

2. 密钥与环境放 `/etc/studio-lottery.env`（权限 600，不要进仓库）：

```ini
PORT=8107
HOST=127.0.0.1
ACCESS_KEY=<部署时注入的密钥>
DATA_FILE=/var/lib/studio-lottery/db.json
```

3. systemd 服务 `studio-lottery`：

```ini
# /etc/systemd/system/studio-lottery.service
[Unit]
Description=Studio Lottery
After=network.target

[Service]
WorkingDirectory=/opt/studio-lottery
ExecStart=/usr/bin/node server/index.js
EnvironmentFile=/etc/studio-lottery.env
Restart=on-failure
User=www-data

[Install]
WantedBy=multi-user.target
```

```bash
sudo chown -R www-data:www-data /var/lib/studio-lottery
sudo systemctl daemon-reload && sudo systemctl enable --now studio-lottery
curl http://127.0.0.1:8107/api/health
```

4. Nginx 反代（注意 `^~` 防静态正则抢匹配、`proxy_pass` 结尾斜杠剥前缀）：

```nginx
location ^~ /lottery/ {
    proxy_pass http://127.0.0.1:8107/;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

5. 更新版本：备份数据文件 → 拉新代码到 `/opt/studio-lottery` → `npm install && npm run build`
   → `systemctl restart studio-lottery`。数据在 `/var/lib/studio-lottery/db.json`，更新代码不影响数据。

官网只需放一个入口链接指向 `https://studio.jevious.top/lottery/`。

## 数据、备份与恢复

- 数据文件：`DATA_FILE`（部署为 `/var/lib/studio-lottery/db.json`），含全部活动、名单、奖品、中奖与刮卡记录。
- 每次写入「写临时文件 + fsync + 原子 rename」；备份轮转（最多每 10 秒一次）`db.json.bak.1` … `.bak.5`。
- 启动时主文件损坏会改名保留为 `db.json.corrupt-<时间>` 并从最新可用备份恢复。
- 手动备份：`cp /var/lib/studio-lottery/db.json /var/backups/lottery-db-$(date +%F-%H%M).json`（运行中可拷）。
- 恢复：停服务 → 备份覆盖数据文件 → 启服务。
- 登录会话只存内存，重启后管理员需重新输入密钥（抽奖数据不受影响）。

## API 一览

公开（活动 token，免登录）：

- `GET  /api/health`
- `GET  /api/public/events/:token` —— 大屏数据（奖品/名单姓名/中奖名单，不含手机号）
- `POST /api/public/events/:token/draw/roll` `{prizeId, count}` —— 摇号
- `POST /api/public/events/:token/draw/wheel` `{name}` —— 转盘
- `POST /api/public/events/:token/scratch/start` `{name, phone}` —— 刮卡开卡（结果封存）
- `POST /api/public/events/:token/scratch/:ticketId/reveal` —— 揭晓（幂等）
- `POST /api/public/events/:token/scratch/flip` —— 大屏翻卡

管理（`Authorization: Bearer <会话令牌>`）：

- `POST /api/admin/login` `{key}` / `POST /api/admin/logout` / `GET /api/admin/me`
- `GET|POST /api/admin/events`，`GET|PUT|DELETE /api/admin/events/:id`
- `POST /api/admin/events/:id/regenerate-token`
- `GET|DELETE .../participants`，`POST .../participants/import` `{text}`，`DELETE .../participants/:pid`
- `GET|POST .../prizes`，`PUT|DELETE .../prizes/:pid`
- `POST .../draw/roll` / `POST .../draw/wheel` / `POST .../scratch/flip`
- `GET|DELETE .../winners`（DELETE=清空重抽），`DELETE .../winners/:wid`，`GET .../export.csv`

## 目录结构

```
studio-lottery-vue/
├── index.html
├── package.json
├── vite.config.js            # base './'，开发代理 /api → 8107
├── server/index.js           # Node 零依赖后端（API + 静态托管，服务端判定抽奖）
├── scripts/smoke-test.mjs    # 本地自测（npm run test:smoke）
├── data/db.json              # 运行时数据（不进 git）
└── src/
    ├── main.js / App.vue     # hash 路由（管理端 + 大屏 + 刮卡）
    ├── api.js                # 相对路径接口封装、会话令牌
    ├── layout/               # 亮蓝顶栏 + 白色左菜单
    ├── components/           # WheelCanvas（转盘）、QrCard、EventFormDialog
    ├── styles/               # admin-theme.css（与会议物料同款）、app.css
    └── views/                # Login / Events / Overview / Participants / Prizes /
                              # Draw（摇号·转盘·翻卡）/ Winners / Screen（大屏）/ Scratch（手机刮卡）
```

## 安全说明

- 密钥只在服务端环境变量里，前端包不含密钥；登录限流 + 常量时间比较。
- 活动 token 为 144 bit 随机串，不可猜；大屏/刮卡链接含 token，请勿外传，泄露时更换链接。
  持 token 者可在大屏页触发抽奖，属现场操作设计；不要把大屏链接发到公开渠道。
- 抽奖与刮卡结果全部服务端判定，刮卡结果开卡时封存、揭晓才下发，前端改代码无法改结果。
- 后端默认只监听 `127.0.0.1`，对外只走 HTTPS 反代；不要把 8107 直接暴露公网。
- 名单与中奖记录含姓名/单位/手机号，数据文件与导出 CSV 请按个人信息妥善保管，备份文件同理。
