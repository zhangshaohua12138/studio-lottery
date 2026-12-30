# 现场抽奖（studio-lottery-vue）

按类型办抽奖的独立管理端：**刮刮乐 / 大转盘 / 红包雨 / 滚动抽奖（摇号）/ 礼花炮**五种类型同属本系统，
左菜单按类型入口、活动列表快捷创建卡点选即建，类型决定玩法页。
Vue 3 + Element Plus 管理端 + 大屏页 + 手机刮卡/加入/抢包页 + Node 原生 http 零依赖后端，
**全部随机判定在服务端**（crypto 随机），前端只做动画展示。
视觉与「会议物料 / 扫码签到 / 值班排班」一致（网关控制台风登录页只输密钥、
亮蓝顶栏 + 白色左菜单选中蓝药丸 + 浅蓝渐变粉彩卡片），密钥由服务端校验，前端包不含密钥。

## 功能

- **管理端**：密钥登录（服务端签发会话令牌，默认保留 7 天）；左菜单「抽奖活动（全部）+
  刮刮乐 / 大转盘 / 红包雨 / 滚动抽奖」按类型筛选，活动内子菜单概览 / 名单 / 奖品（红包雨为红包设置）/
  开始（红包雨为控制台）/ 记录；快捷创建四卡点选即建，新建/编辑/开启关闭/删除。
  首次启动预置一场可删示例红包雨活动（删后不复活）。
- **是否收集信息**（每场活动可开关，默认开）：开=手机参与填姓名+手机号，按手机号查重/限次；
  关=手机免填直接参与，用设备标识（localStorage 设备ID，服务端只存哈希）防重复/限次，
  名单与记录显示「匿名·设备编号」，大屏与记录兼容两种模式。
- **存量兼容**：旧活动无类型字段，按已有中奖/刮卡痕迹归类显示并保留三种玩法，
  默认收集信息=开，不丢数据；编辑时改类型并保存才收敛为单玩法。
- **参与名单**：粘贴导入（姓名 / 单位 / 手机号，单位与手机号可空，支持 Excel 三列粘贴），
  自动去重（有手机号按手机号、无手机号按姓名+单位），错误行报告，搜索 / 移除 / 清空，
  名单标注来源（导入 / 扫码加入 / 匿名设备）与「已中奖 / 奖池中」；
  滚动/转盘活动另有**手机扫码加入**（`#/join/:token`）入池，收集开关决定填信息或免填匿名。
- **奖品设置**：名称、等级、数量；转盘权重（默认等于数量）与「谢谢参与」落空扇区仅大转盘显示。
- **五种类型玩法**（类型决定管理端「开始」页与大屏玩法页，存量活动保留三页签）：
  1. **滚动抽奖（摇号）**：大屏滚动名单（导入或扫码加入，匿名显示编号），点「停」服务端抽出；
     可设一次抽 N 人，中奖者默认自动移出奖池（活动设置可改为允许重复中奖）。
  2. **大转盘**：Canvas 转盘，扇区按奖品权重；现场为指定参与者代转（收集关可留空匿名转），
     或参会者扫码加入后手机自助转（按手机号/设备限次）；服务端先判定，动画再转到对应扇区。
  3. **刮刮乐**：手机扫码刮涂层开奖（收集开填姓名+手机号，关免填设备防重复）；
     结果**服务端开卡时预先判定并封存**（不下发前端），刮开过半揭晓，防作弊；
     每人限刮次数服务端计数；也可大屏 / 管理端点击翻卡。
  4. **红包雨**：快捷创建填时长/红包总数/金额区间/每人上限/大奖个数+奖品名/收集开关；
     概览给大屏+手机抢包二维码，名单看已加入与战绩，「红包设置」改参数，
     「开始红包雨」控制台开始/结束/重置，中奖记录为排行榜+抢包明细（CSV 导出）。
     大屏等待大二维码+已加入人数、进行中飘红包+倒计时+剩余+实时排行榜+最近抢到播报、结束最终排名；
     手机加入（收集开姓名手机号查重，关免填设备防重复）后点落下的红包抢（金额飘字+大奖提示+震动），
     显示累计金额/个数/排名。服务端预生成红包池同步出池判定：防超发、同包防重、每人上限、
     200ms 限速，到时/抢完自动结束；**重置保留同一活动/二维码/名单**，只清记录恢复池，
     换链接才作废旧码。原独立红包雨工具 `/hongbao/` 已并入，旧地址跳转本系统红包雨类型页。
  5. **礼花炮**：大屏左侧奖项档位（档位名、奖品、名额、剩余角标）+ 姓名墙，右侧卡通礼花炮机器
     （滚轮窗、按钮、齿轮装饰，纯 CSS/SVG 自绘）；点「开炮」或按空格，服务端先定中奖人与奖项并落记录，
     动画依次演出姓名牌吸入炮口 → 滚轮滚动 → 光束纸屑 → 中奖大卡定格（姓名、部门·编号、奖品、该档剩余量），
     动画期间冻结名单与滚轮集合；支持连抽、全屏、WebAudio 合成炮声/欢呼音效（可关）。
     现场功能做实：**临时加奖**（档位名额 +1 并留加奖记录）、**退回奖池**（记录标记作废、名额恢复、人回池）、
     **缺席弃权**（名额恢复、该人本活动后续不再抽中、记录标弃权）；名单导入支持姓名/部门/编号/手机号。
- **中奖记录**：列表、按奖项 / 玩法 / 关键词（含设备编号）筛选、按奖项统计（共多少 / 已抽 / 剩余）、
  导出 CSV（含设备编号列）、删除单条（释放名额）、**清空重抽**（记录 + 限次一并重置）；
  红包雨为排行榜+抢包明细，导出 CSV 含两部分，重置保留名单/二维码。
- **大屏页**：免登录 token 链接（`#/screen/:token`，短链 `/screen/:token`），
  深色喜庆大字按类型玩法 + 中奖名单墙（匿名编号照常显示）；红包雨大屏为飘红包+实时排行榜（1 秒刷新）。
- **手机页**：刮刮乐 `#/scratch/:token`、扫码加入 `#/join/:token`、红包雨抢包 `#/hongbao/:token`（均有短链），
  二维码在活动概览按类型给出，可下载 / 打印。
  大屏与刮卡共用活动 token，泄露时在概览「更换链接」使旧码失效。
- **后端**：Node 原生 http，零第三方依赖；JSON 文件持久化（原子写 + 备份轮转 + 损坏恢复）；
  管理 API 鉴权、输入校验、限流（登录 10 次/5 分钟/IP、抽奖 120 次/分钟/IP、刮卡 60 次/分钟/IP）；
  同时托管前端 `dist/` 静态文件，SPA fallback。

## 本地运行

```bash
npm install
npm run build
ACCESS_KEY=<管理员密钥> npm start        # 默认 http://127.0.0.1:8107/
npm run test:smoke                      # 自测：登录/四类型建活动/导入/四种玩法/红包雨并发防超发/记录/导出/大屏/静态资源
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
- `GET  /api/public/events/:token` —— 大屏数据（类型/收集开关/奖品/名单姓名/中奖名单，不含手机号）
- `POST /api/public/events/:token/join` `{name, phone}` 或 `{deviceId}` —— 扫码加入名单（查重/设备防重，幂等）
- `POST /api/public/events/:token/draw/roll` `{prizeId, count}` —— 滚动抽奖
- `POST /api/public/events/:token/draw/wheel` `{name, phone}` / `{self, deviceId}` —— 转盘（自助转限次）
- `POST /api/public/events/:token/scratch/start` `{name, phone}` 或 `{deviceId}` —— 刮卡开卡（结果封存）
- `POST /api/public/events/:token/scratch/:ticketId/reveal` —— 揭晓（幂等）
- `POST /api/public/events/:token/scratch/flip` —— 大屏翻卡
- `GET  /api/public/events/:token/hongbao/state` —— 红包雨大屏/手机状态（排行榜不含手机号）
- `POST /api/public/events/:token/hongbao/me` `{phone}` 或 `{deviceId}` —— 我的抢包战绩
- `POST /api/public/events/:token/hongbao/grab` `{packetUid, phone|deviceId}` —— 抢红包（服务端判定）

管理（`Authorization: Bearer <会话令牌>`）：

- `POST /api/admin/login` `{key}` / `POST /api/admin/logout` / `GET /api/admin/me`
- `GET|POST /api/admin/events`，`GET|PUT|DELETE /api/admin/events/:id`
- `POST /api/admin/events/:id/regenerate-token`
- `GET|DELETE .../participants`，`POST .../participants/import` `{text}`，`DELETE .../participants/:pid`
- `GET|POST .../prizes`，`PUT|DELETE .../prizes/:pid`
- `POST .../draw/roll` / `POST .../draw/wheel` / `POST .../scratch/flip`
- `GET .../hongbao` —— 红包雨控制台状态/排行榜/明细；`POST .../hongbao/start|end|reset`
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
    ├── components/           # WheelCanvas（转盘）、PacketRain（红包雨 canvas）、HongbaoBoard（红包雨大屏）、QrCard、EventFormDialog
    ├── styles/               # admin-theme.css（与会议物料同款）、app.css
    └── views/                # Login / Events / Overview / Participants / Prizes（红包设置）/
                              # Draw（摇号·转盘·翻卡·红包雨控制台）/ Winners / Screen（大屏）/
                              # Scratch（手机刮卡）/ Join（扫码加入）/ HongbaoPlayer（手机抢包）
```

## 安全说明

- 密钥只在服务端环境变量里，前端包不含密钥；登录限流 + 常量时间比较。
- 活动 token 为 144 bit 随机串，不可猜；大屏/刮卡链接含 token，请勿外传，泄露时更换链接。
  持 token 者可在大屏页触发抽奖，属现场操作设计；不要把大屏链接发到公开渠道。
- 抽奖与刮卡结果全部服务端判定，刮卡结果开卡时封存、揭晓才下发，前端改代码无法改结果。
- 后端默认只监听 `127.0.0.1`，对外只走 HTTPS 反代；不要把 8107 直接暴露公网。
- 名单与中奖记录含姓名/单位/手机号，数据文件与导出 CSV 请按个人信息妥善保管，备份文件同理。
