# vAI Search

免费、多引擎、不追踪的搜索。输入一句话，它判断你想找什么，同时去合适的来源取回结果，去重、排序后按谷歌式的版面呈现。

- 线上地址：**https://s.xmzf.space**
- 运行在 Cloudflare Workers 上（前端是静态资源，后端是同一个 Worker），世界任何地方都能打开，中国大陆可以直接访问。
- 搜索管线的思路与部分代码来自开源项目 [Jev Search](https://github.com/superagents-lab/jev-search)（MIT，Copyright © 2026 Search1API）；付费的 Search1API 后端被换成了一组免费、无需密钥、非中国大陆厂商的搜索引擎。

## 界面与体验

- **搜索与筛选** 首页可直接切换 AI 模式，或选择图片、视频、资讯、学术和代码搜索。结果页可在「筛选」中一次应用时间、排序、安全搜索和多项来源设置。搜索框支持 `"精确短语"`、`-排除词`、`site:example.org` 和 `filetype:pdf`。系统按标题与摘要比对词语，按网址比对站点与文件扩展名。自定义日期范围筛选具有有效发布日期的结果，起止日期均包含在内。安全搜索仅使用向上游传递过滤级别的来源。点击图片打开预览，用左右方向键切换，按 Esc 关闭。
- **AI 概览与 AI 模式**：`全部` 页在结果上方按需出现一张可折叠的 AI 概览卡（流式写入、内嵌 [n] 引用编号、可展开的来源列表）；`AI 模式` 是流式的完整分节回答、要点后来源胶囊、右侧「引用」面板和底部追问框。复制回答时会附上引用网址。判官（Clef）决定“有没有必要出概览”，**正文由单独的 OpenAI 兼容语言模型（Lunora `deepseek-v4.1-flash`）生成**，并按用户所选的**界面语言**（中文/English）回答。普通提问可复用共享 KV 答案。AI 模式会将已完成的对话和引用保存在当前浏览器，可在「AI 历史」中恢复、关闭保存、删除单条或清空。最近 25 段对话各保留开头和最新轮次，最多 40 轮。
- **SEO / GEO**：首页与「关于」页由 Worker 注入各自的 title、description、canonical、Open Graph 与 JSON-LD（`src/seo.ts`、`web/seo.ts`），搜索结果等 SPA 回退页保持 `noindex`；提供 `sitemap.xml`、`llms.txt` 并在 robots 里声明站点地图。
- **热土账号登录**：右上角是 Google 风格的「登录」按钮 / 头像菜单，`/login` 是居中的 Google 风格登录卡片；点击后跳转热土统一身份，登录成功回到原页面，退出在头像菜单里。详见「热土账号登录」一节。
- **Material Design 3**：整套颜色令牌由 `scripts/tokens.mjs` 从一个种子色（`#5b5ce2`）生成（TONAL_SPOT 方案，浅色与深色两套）；形状、层级、字体比例、状态层与动效都是 MD3 的写法。图标来自 Material Symbols，打包成内联路径，没有图标字体。
- **中英双语**：默认跟随浏览器语言（中文→简体中文，其余→English），设置里可随时切换；深色 / 浅色 / 跟随系统同样在设置里切换，只保存在本机。
- **为中国大陆访问而做的取舍**：没有任何外部字体或 CDN；搜索结果与知识卡里的 Wikipedia、YouTube 图片由 Worker 代理（`/api/image`）；站点图标由 `/api/favicon` 代理，取不到时显示首字母头像。
- **流式结果**：每个来源一条独立通道，结果边到边显示；已经出现的行不会跳动（稳定排序），同一网址被多个引擎找到时合并为一条并标注。
- **丰富的结果版面**：搜到一个明确的对象（人物、机构、地方……）时，结果上方出现实体页头——名称、一句话身份、图片拼贴和「出生 / 总部 / 创立」等信息卡；宽屏右侧是「简介」栏：文章开头（可展开）、事实表和「用户还搜索了」。同一站点有多条结果时，它的首页下面挂出站内链接；最新报道是可横滑的卡片；百科条目带缩略图；没有实体时右栏改放图片和视频。窄屏上页头在最上面，详情点「了解更多」展开。
  - 资料来自 Wikipedia 与 Wikidata 的公开接口（免密钥，`src/search/knowledge.ts`），全部由 Worker 取回：文字随搜索流下发，图片经 `/api/image` 代理，所以读者不必能打开维基百科。中文搜索按简体取值（`variant=zh-cn`），维基数据里仍是繁体的名称与描述、以及条目的标题，由维基百科转成简体（标题的转换与判官评分并行，不增加等待），日期与数量按中文习惯书写。卡片只在维基百科的首条结果确实是搜索对象时出现（判官评分不足 0.5 的条目不成卡）。取数与判官重排并行，不拖慢结果；整张卡按「语言 + 标题」缓存 7 天，任何一步失败或超时（5 秒）只是少显示一部分。

## 结果从哪里来

全部是免费、无需密钥、不是中国大陆厂商的搜索引擎：

| 标签页 | 来源 | 方式 |
| --- | --- | --- |
| 网页 | **Yahoo! JAPAN**（Google 级索引、直链）、**DuckDuckGo**、**Brave Search**、Mwmbl、BoardReader、**Wikipedia** | Yahoo! JAPAN 经 VPS 网关白名单中转，由 Worker 解析；DuckDuckGo / Brave / Mwmbl / BoardReader 由 VPS 上的自建 SearXNG 提供；Brave 的跳转链接由 Worker 还原为真实网址；Wikipedia 由 Worker 直连 API |
| 资讯 | **Bing News**（默认）、DuckDuckGo News（需在“来源”里手动勾选） | SearXNG |
| 图片 | **Bing 图片**、Openverse、Wikimedia Commons | SearXNG |
| 视频 | **YouTube**、**Bing 视频**（默认）、DuckDuckGo 视频（手动勾选） | SearXNG |
| 学术 | **arXiv**、**论文数据库**（Crossref、Semantic Scholar、OpenAlex、Europe PMC）、PubMed（手动） | SearXNG |
| 代码 | **GitHub**、**Stack Overflow**、**MDN**、**npm**、**crates.io** | SearXNG / npm 由 Worker 直连 |

为什么需要一台 VPS：Cloudflare Workers 自己的 `fetch` 拿不到浏览器级的 TLS 指纹，DuckDuckGo、Brave、Bing 系列、YouTube 等会把它挡掉；而 Yahoo! JAPAN 反过来会拒绝 Cloudflare 的网络。所以：

```
浏览器 ──HTTPS──▶ Cloudflare（Worker：/api/*、静态页面）
                      │  fetch
                      ├──▶ 直连 API：Wikipedia、Hacker News、npm、Google 联想词、图标/图片服务
                      └──▶ Cloudflare Tunnel ──▶ VPS（用户的用户态进程，无 root）
                                                     ├─ gateway.mjs      密钥校验、全局每分钟限额、白名单中转（/relay）
                                                     ├─ SearXNG          以浏览器指纹抓取引擎，输出 JSON
                                                     └─ cloudflared      只出不进，无需开放 VPS 端口
```

## 目录

```
src/                     Worker 后端（TypeScript，由 cf build 打包）
  worker.ts              路由：/api/* 与 /healthz；其余请求交给静态资源
  pipeline.ts            流式搜索管线：判官 → 每来源一条通道 → 重排 → NDJSON 事件
  api/                   search（POST，NDJSON）、auth（热土登录回调与 /api/me）、suggest、favicon、image、config、校验与同源头校验
  ai/                    AI 答案格式、系统提示词、语言模型客户端、跨用户复用缓存
  judge/                 判官接口；启发式判官（内置，永远可用）；System One 决策模型客户端（Clef、Jev 等）
  search/                来源表、SearXNG 适配器、Yahoo! JAPAN 解析、Brave 链接还原、直连引擎、知识卡（knowledge.ts）、排序/合并/稳定序/新鲜度/缓存
web/                     前端（Preact + Vite，无路由库）
  app.tsx, router.ts     地址栏即状态：/search?q=…&v=…&w=…&s=…&p=…&o=newest
  store.ts, prefs.ts     极小的外部 store、主题与语言偏好
  i18n.ts                中英文案表
  search/                流式读取、搜索会话状态（复用后端的合并与排序规则）、站内链接分组、宽窄屏判断
  components/            首页、结果页、筛选条、结果行、图片网格、视频卡片、资讯卡片、实体页头、知识面板、关于页…
  icons.ts               Material Symbols 内联路径（由 scripts/icons.mjs 生成）
  styles/                tokens.css（生成）、base.css、app.css
deploy/vps/              部署到 VPS 的文件：gateway.mjs、settings.yml、systemd 用户服务、env 示例
scripts/                 tokens.mjs（颜色令牌）、icons.mjs（图标）、headers.mjs（CSP 等响应头）、search-once.ts（命令行搜索）
test/                    单元测试（node --test，模拟网络）
public/                  标志（v-mark.png、favicon.png、apple-touch-icon.png、icon-192/512.png）、manifest、robots.txt、_headers（生成）
cloudflare.config.ts     Worker 的唯一配置：名称、域名、绑定、静态资源
```

## 开发

需要 Node.js ≥ 22（本项目在 24 上开发），以及 pnpm。

```sh
pnpm install
pnpm dev          # 本地 cf dev（读取 .dev.vars）
pnpm typecheck    # cf workers types + 三个子项目分别 tsc（Worker / 前端 / 测试）
pnpm test         # node --test，全部单元测试
pnpm build        # 生成 _headers，再 cf build（Vite 构建前端与 Worker）
pnpm deploy       # pnpm build && cf deploy --prebuilt
pnpm tokens       # 重新生成 web/styles/tokens.css（--seed "#rrggbb" 可换品牌色）
pnpm icons        # 重新生成 web/icons.ts
```

关于 `cf` 版本：本项目的 `cloudflare.config.ts` 使用 `cf/config` 的 **v1 Build Output**，在 `package.json` 里固定了 `cf@1.2.0` 和 `@cloudflare/vite-plugin@2.2.0`。如果全局 `cf` 还是更早的 1.0 beta（只认 v0 Build Output），`cf build` 会报 “no root config found at .cloudflare/output/v0/config.json”。请升级全局 CLI（`npm i -g cf@latest`），或者只用项目内的版本（`pnpm exec cf …` / Windows 下 `node_modules\.bin\cf.cmd …`）。

命令行快速看一眼管线（读取 `.dev.vars` 里的 `SEARXNG_URL` 与 `SEARXNG_KEY`）：

```sh
node scripts/search-once.ts "cloudflare workers rate limits" all week 2
```

## 密钥与环境变量

Worker 的配置都在 `cloudflare.config.ts` 的 `env` 里：

| 名称 | 类型 | 说明 |
| --- | --- | --- |
| `SEARXNG_URL` | 文本 | VPS 网关的隧道地址，默认 `https://s-api.xmzf.space` |
| `SEARXNG_KEY` | 密钥 | Worker 与网关共享的访问密钥（请求头 `x-vai-key`）。`.dev.vars` 里填，部署时 `--secrets-file .dev.vars` 上传 |
| `RENGINE_TOKEN` | 密钥 | 热土引擎软件 Token（软件 `vAI_Search`，ID 94），用于换取登录 Key 和签名会话 Cookie；放在 `.dev.vars` / GitHub Actions Secrets，不进仓库 |
| `AI` | Workers AI 绑定 | 兜底决策模型 Clef 跑在这里（`bindings.ai({ dev: { remote: true } })`），不需要密钥 |
| `JEV_PROVIDERS` | 文本 | 判官模型链，按顺序回退：`typesafe,clef,clef-flash`（Jev 为主，Clef 兜底） |
| `TYPESAFE_API_KEY` | 密钥 | JevModel 的 API Key（放在 `.dev.vars` / GitHub Actions Secrets，不进仓库） |
| `TYPESAFE_BASE_URL` | 文本 | JevModel 端点前缀，默认 `https://jevmodel.org`（实际请求 `{base}/v1/systemone`） |
| `TYPESAFE_MODEL` | 文本 | Jev 模型名，默认 `jev-1.14.0`（1× 免费层；`jev-latest` 同样映射到它） |
| `AI_CACHE` | KV 绑定 | AI 答案跨机房复用；命名空间 `vai-search-ai-cache` |
| `AI_LIMITS` | D1 绑定 | 原子计数：每个 IP 每日 10 次 AI 对话、每分钟 8 次突发限制、全站每日 200 次生成上限；搜索 10 秒突发计数与 Turnstile 凭证摘要；数据库 `vai-search-ai-limits` |
| `SUMMARY_API_KEY` | 密钥 | 语言模型密钥（Lunora；放在 `.dev.vars`，占位值 `unset` 时 AI 功能关闭） |
| `SUMMARY_BASE_URL` | 文本 | OpenAI 兼容端点前缀，默认 `https://api.uselunora.com/v1` |
| `SUMMARY_MODEL` | 文本 | 语言模型名，默认 `deepseek-v4.1-flash` |
| `SEARCH_RATE_LIMIT` | Rate Limit 绑定 | 每个 IP 每分钟 10 次 `/api/search`；`namespace` 必须是纯数字且在账号内唯一 |
| `AI_RATE_LIMIT` | Rate Limit 绑定 | AI 模式更严：每个 IP 每分钟 8 次 AI 请求 |
| `TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY` | 密钥绑定 | 控制台中为站点创建的 Turnstile widget 的站点密钥和服务端密钥 |
| `SEARCH_VERIFICATION_SECRET` | 密钥 | 独立生成的随机值，至少 32 字符，用于签发短期验证 Cookie |
| `VERIFY_RATE_LIMIT`、`AUX_RATE_LIMIT` | Rate Limit 绑定 | 验证提交、联想词与媒体代理的独立限流（边缘近似限流，只作第一层） |
| `ASSETS` | 静态资源绑定 | 由 `bindings.assets()` 提供，Worker 用它返回页面 |

复制 `.dev.vars.example` 为 `.dev.vars`（已 gitignore）并填写；不要提交任何密钥。VPS 侧的密钥见 `deploy/vps/env.example`。

## 自动部署

推送到 `main` 后由 GitHub Actions 自动部署（`.github/workflows/deploy.yml`）：依次运行 `pnpm typecheck`、`pnpm test`、`pnpm build`，再用项目内的 `cf` 执行 `cf deploy --prebuilt --secrets-file .dev.vars`。仓库 Secrets 需要 `CLOUDFLARE_API_TOKEN`（Workers Scripts/KV/D1/Routes 权限的受限令牌）、`SEARXNG_KEY`、`SUMMARY_API_KEY`、`RENGINE_TOKEN`、`TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY`、`SEARCH_VERIFICATION_SECRET`、`TYPESAFE_API_KEY`（JevModel 的 Key，占位 `unset` 时会跳过 Jev 只用 Clef）。也可以本地手动 `pnpm deploy`。

## 热土账号登录

登录走热土引擎统一身份（REngine）的登录链接 + OAuth 风格授权码模式（`TE=true`）：

1. `GET /auth/login?next=/search?...`：Worker 用 `RENGINE_TOKEN` 调 `GET https://api.rengine.top/login-token` 换取 10 分钟有效的 `login_key`，生成随机 `state` 写入 HttpOnly Cookie，然后 302 到 `https://authlogin.rengine.top/?port=<回调>&type=loginkey&v=<login_key>&state=<state>&env=web&TE=true`。
2. 用户在热土完成登录（含 2FA）后回跳 `GET /auth/callback?type=code&v=<授权码>&state=...`：校验 `state`，Worker 在服务端调 `POST https://api.rengine.top/exchange` 换用户 access_token（只存在 Worker 内存，绝不进浏览器），再调 `/verify-access-token` 和 `/get-user-by-token` 取用户信息。
3. Worker 用 HMAC-SHA256（密钥由 `RENGINE_TOKEN` 派生）签发 `vai_session` HttpOnly + Secure + SameSite=Lax Cookie（30 天，含 uuid / 用户名 / 邮箱 / 过期时间），302 回 `next`。
4. `GET /api/me` 返回当前登录用户；`POST /auth/logout` 清 Cookie。
5. 前端 `web/auth.ts` 维护会话状态：首页、结果页、AI 页和关于页右上角显示 Google 风格的「登录」胶囊或首字母头像（下拉显示姓名/邮箱与退出登录）；`/login` 是居中的 Google 风格登录卡片，已登录时显示账号并提供继续/退出。

`/auth/*` 必须在 `cloudflare.config.ts` 的 `assets.runWorkerFirst` 中，否则会被 SPA 回退吞掉。

AI 历史在当前浏览器按热土账号与访客分开管理。登录状态由 `/api/me` 确认，获取失败时暂停本地历史读写。退出后再次登录原账号可继续查看该浏览器保存的对话。同一浏览器的访客共用访客历史，使用公用设备时可关闭保存或清空历史。

### 启用全站搜索验证

1. 在 Cloudflare 创建 Managed Turnstile widget，并把正式搜索域名加入 widget 的域名设置。
2. 在 GitHub Actions Secrets 或本地 `.dev.vars` 填写三项验证配置。签名密钥可用 `openssl rand -hex 32` 生成。
3. 部署后在预发布环境验证普通搜索、短时突发触发、通过后继续，以及主要访问地区的组件加载。三项配置同时有效时启用验证。

普通请求不加载 Turnstile 脚本。默认按 IP 检测，10 秒内超过 8 次搜索时触发验证；计数用 D1 的原子行（`search_burst`，按 IP 哈希与 10 秒桶，不存原始 IP），不依赖边缘 Rate Limit 绑定的近似计数。多人共用出口 IP 时可能一起达到阈值，可调整 `src/api/verification.ts` 的 `BURST_LIMIT`。访客和登录用户遵循相同规则。

触发验证的搜索在访问上游和扣除 AI 额度前暂停，验证通过后重发原请求。通过状态保存在十分钟的同源 Cookie 里，各分类和 AI 追问通用。现有搜索和 AI 硬限额继续生效。联想词、图标和图片代理分别限制需要访问上游的请求，缓存命中照常返回。D1 的 `verification_tokens` 表只记录短期凭证摘要，防止重复兑换。线上已创建 Managed Turnstile widget（域名 `s.xmzf.space`，站点密钥/服务端密钥/签名密钥在 GitHub Actions Secrets 与 `.dev.vars`）。

## 判官与 Jev 模型

判官层是可插拔的。没有配置任何模型时，内置的**启发式判官**回答一切：它用规则判断时间窗口、该查哪些来源、把请求裁成关键词，并按词面覆盖度给结果打分（确定、零成本、即时）。配置模型后，模型先回答；模型未配置、失败或被限流时，**自动回退**到启发式，搜索永远不会因为模型而停下来。

线上默认用 JevModel 托管的 **Jev 1.14**（System One 协议，`POST https://jevmodel.org/v1/systemone`，`model: jev-1.14.0`，1× 免费层；`jev-latest` 也映射到它）作为主判官，Cloudflare Workers AI 的 **Clef**（`@cf/cloudflare/clef` 27B 为主，`@cf/cloudflare/clef-flash` 9B 兜底）作为故障、额度或限流时的后备。模型链写在 `cloudflare.config.ts`：

```ts
// cloudflare.config.ts（worker.env 内）
JEV_PROVIDERS: bindings.text(process.env.JEV_PROVIDERS ?? "typesafe,clef,clef-flash"),
TYPESAFE_API_KEY: bindings.secret(),                                   // .dev.vars / GitHub Secrets
TYPESAFE_BASE_URL: bindings.text(process.env.TYPESAFE_BASE_URL ?? "https://jevmodel.org"),
TYPESAFE_MODEL: bindings.text(process.env.TYPESAFE_MODEL ?? "jev-1.14.0"),
AI: bindings.ai({ dev: { remote: true } }),
```

JevModel 对单次请求的限制是 **最多 8 个问题、每个 choice 最多 20 个选项、120 请求/分钟**，所以 `src/judge/systemone.ts` 的 `callTypeSafe` 会自动把问题按 8 题一批并行发送并合并答案与用量；超过 20 个选项的 choice（如选片段）拆成均衡的若干片（`name__0`、`name__1`…）再按概率合并，后续分片只带简短指令引用首个分片以省 token。`rerank` 在含 `typesafe` 的链上按 8 行一批（每批 `state.results` 只含本批结果），其余提供方仍按 40 行一批。

实测（2026-12-24，JevModel `jev-latest`）：意图判断 3 次并行请求约 2.9 s、约 2.95k 输入 token；3 个来源的选片段 3 次请求约 2.1–4.9 s、约 1.9–3.6k token；3 条结果重排约 2.7 s、645 token；固定来源的标签页意图判断（2 题）约 1.8 s、575 token。JevModel 只按输入 token 计费、输出免费，免费层共 100k 输入 token，按一次完整搜索约 8–12k token 估算约能跑 8–10 次，用完后自动回退到 Clef；长期使用需在 jevmodel.org 购买 token 包。

兜底的 Clef 实测（2026-12）：意图判断约 330–640 ms，逐来源选片段约 200–300 ms，相关性重排每通道约 200–670 ms。免费版每天 10,000 神经元，所以判官调用做了几处瘦身：提问相同的来源合并成一题（23 题 → 16 题）；标签页或显式来源已经固定来源时，不再问来源题；选片段不再重复发送候选词；重排题干缩短，摘要截到 160 字；成功结果按请求缓存（意图与选片段 12 小时、重排 6 小时），重复搜索不再花额度。估算一次新搜索约 120–200 神经元（`clef` 约 50–80 次搜索/天，`clef-flash` 约 100–200 次/天）；用完后自动回退到启发式，搜索照常。Jev 返回 402/429/5xx 时 `systemOne` 按链顺序切到 `clef` → `clef-flash`；全部失败时 `guarded()` 回退到启发式，搜索不会停。

时间窗口只发给真的支持时间过滤的来源（`sources.ts` 的 `timeFilter`）：SearXNG 的 GitHub、Stack Overflow、arXiv、论文库等引擎带 `time_range` 会返回 0 条，因此它们不参与窗口过滤。

想改用其他 System One 兼容端点或模型时，改 `cloudflare.config.ts` 的 `env` 或本地环境变量（`JEV_PROVIDERS`、`TYPESAFE_BASE_URL`、`TYPESAFE_MODEL`）再部署：

```ts
// 示例：本地开发指向临时代理
// JEV_PROVIDERS=typesafe,clef TYPESAFE_BASE_URL=http://127.0.0.1:8790 TYPESAFE_MODEL=jev-latest pnpm dev
```

- 支持并已在配置解析中识别的提供方：`typesafe`（Jev / JevModel，`TYPESAFE_API_KEY`）、`vercel`（Vercel AI Gateway，`AI_GATEWAY_API_KEY`）、`cloudflare`（Workers AI 绑定 `AI`，模型如 `typesafe/jev`、`@cf/cloudflare/clef`）、`clef` / `clef-flash`（同样走 `AI` 绑定）、`openai`（OpenAI Decisions，`OPENAI_API_KEY`）。别名与顺序写在 `src/judge/config.ts`；`TYPESAFE_API_KEY` 为空或 `unset` 时 `typesafe` 自动跳过，链退化为 `clef,clef-flash`。
- `/api/config` 会列出可用的模型；`POST /api/search` 可带 `m`（模型 id）指定某一个，不带则用整条链。
- 验证：部署后访问 `https://s.xmzf.space/api/config`，`judge` 应从 `heuristic` 变成 `model`，`models` 出现对应条目；搜索事件的 `intent.judge` 会显示模型/提供方。

## AI 概览、AI 模式与答案复用

Clef 是决策模型，只回答问题，不写正文：它在 `inferIntent` 里多答一个 `overview` 概率（≥ 0.5 且结果来自至少 3 个站点才写概览）。**AI 正文由单独的 OpenAI 兼容语言模型生成**：线上端点 `https://api.uselunora.com/v1`、模型 `deepseek-v4.1-flash`（`cloudflare.config.ts` 的 `SUMMARY_BASE_URL` / `SUMMARY_MODEL`），密钥只放在 `.dev.vars` 的 `SUMMARY_API_KEY` 里、部署时作为 Worker secret 上传；`unset` 时 AI 功能关闭，普通搜索照常。

- **入口**：标签栏最前面是「AI 模式」，其后是「全部」；「全部」页在结果上方按需显示 AI 概览，超过 4 行时出现「展开」。
- **语言跟随界面**：前端把用户所选的界面语言（`zh-CN` / `en`）随 `/api/search` 的 `lang` 字段发送；服务端把它写进系统提示词（`The user's interface language is …; every word … must be written in …`）和用户消息，标题、摘要、小节和要点统一用该语言，与问题和来源的语言无关。
- **认识自己**：系统提示词开头写明 `You are vAI, the AI assistant built into vAI Search … made by XMZF Studio`，被问“你是谁 / 谁做的”时回答自己是 vAI 搜索的 AI 助手，不冒充 ChatGPT、Gemini、Bing 或 DeepSeek。
- **流式**：模型请求带 `stream: true`，Worker 逐块解析 SSE 增量（忽略 `reasoning_content`，并把半到达的 JSON 容错解析，见 `src/ai/partial.ts`），以 `{type:"ai_partial"}` 事件把当前快照推给页面（节流 ≥ 80 ms），最后发完整的 `{type:"ai"}`。AI 模式在 `done` 之前发答案；「全部」页概览在 `done` 之后发，结果先上屏。`deepseek-v4.1-flash` 请求带 `thinking: {type:"disabled"}` 以缩短等待。
- **追问与上下文**：AI 模式页底部有「继续追问…」输入框；前端把最近若干轮（直到 100,000 字符上下文上限，最多 40 轮、单轮答案 ≤ 20,000 字）作为 `history` 发给后端，服务端同样校验并只保留预算内最新的轮次。检索用「上一问 + 追问」合并后的词找回来源，提示词同时带对话上下文；每轮回答单独流式追加在页面里。
- **答案格式**（`src/ai/answer.ts` 与 `src/ai/prompt.ts` 记录并版本化，`AI_PROMPT_VERSION = "v8"`，`AI_ANSWER_VERSION = 1`）：
  - 概览让模型只回 JSON：`{"heading": string, "summary": string}`；AI 模式多回 `sections: [{heading, bullets: [{text, cites: number[]}]}]`。
  - `summary` 用 `[n]` 内嵌引用，`bullets[].cites` 用编号；编号对应提示词里给出的 1..8 条来源。模型**不写网址**，Worker 把编号映射回真实结果行，越界编号直接丢掉——这样编不出假链接。
  - **Markdown 与代码块**：提示词允许在字符串里使用 Markdown（粗体、斜体、行内代码、``` 代码块、标题、列表），要求不输出 HTML 并把换行/引号编码进 JSON；`normaliseCitations` 不会把代码块或行内代码里的 `[n]` 当引用；前端 `web/components/AiParts.tsx` 用纯 VDOM 的轻量 Markdown 渲染器渲染（**不注入 HTML**，链接只接受 http/https），代码块横向滚动。
  - 落地答案（`AiAnswer`）带 `version`、`prompt`、`mode`、`heading`、`summary`、`sections`、`sources`、`model`、`generatedAt`。
- **复用**：共享 KV 的 key 由格式版本、提示词版本、界面语言、时间窗、模式和规范化查询组成。命中直接返回（`cached: true`），无需再次生成；TTL 按时间窗为 6 小时到 7 天。带对话历史的追问及使用高级筛选的答案跳过共享答案缓存。
- **防滥用**：`/api/search` 每 IP 每分钟 10 次（近似边缘限流）；AI 模式另有 `AI_RATE_LIMIT`（每分钟 8 次/IP）和 D1 原子计数（`src/ai/limits.ts`）：每次 AI 模式的提问或追问都计入**每 IP 每日 10 次对话**（含命中缓存的轮次），同一 IP 每分钟最多 8 次；未命中缓存的生成再受每 IP 每日 10 次（完整）/ 20 次（概览）与全站每日 200 次上限约束；超限返回 `reason:"limited"`，页面友好提示，普通搜索不受影响。上下文总长上限 100,000 字符，单次输出设上限。
- **答案来源**：取已打分结果里的文本页（web/news/paper/code/reference/discussion），按相关性排序、去重、每站最多 2 条，最多 8 条。模型失败或来源不足时页面如实提示，不影响普通结果。

## VPS 后端（用户态，无 root）

VPS 是与朋友共用的，所以后端全部跑在自己的 `$HOME` 下：不装系统包、不用 docker、不碰其它服务、不开放入站端口。

```sh
# 1. 用户态工具与 SearXNG（Python venv）
mkdir -p ~/vai-search/bin && cd ~/vai-search
#    uv（下载到 bin/），SearXNG 从 git master 安装到 venv/：
#    git clone --depth=1 https://github.com/searxng/searxng.git && venv/bin/pip install -r requirements.txt msgspec setuptools && venv/bin/pip install --no-build-isolation -e .
#    cloudflared（官方二进制放到 bin/cloudflared）

# 2. 配置文件
#    把 deploy/vps/gateway.mjs、deploy/vps/settings.yml 复制到 ~/vai-search/
#    按 deploy/vps/env.example 写 ~/vai-search/env（chmod 600）

# 3. systemd 用户服务
mkdir -p ~/.config/systemd/user
cp deploy/vps/systemd/*.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now vai-searxng vai-search-gateway vai-search-tunnel
loginctl enable-linger "$USER"    # 退出登录后也保持运行
```

各组件：

- **`settings.yml`**：只保留需要的引擎（`keep_only`，因此不含任何国内引擎）；`limiter: false`、`public_instance: false`，只监听 `127.0.0.1:8888`；输出 JSON；`suspended_times` 调短（被拒绝的引擎几分钟后重试，而不是默认的一整天）。引擎逐个实测后启停，每条都写明了原因。
- **`gateway.mjs`**：只监听 `127.0.0.1:8081`，校验 `x-vai-key`（SHA-256 + 常量时间比较），只代理 `/search`、`/autocompleter` 和白名单中转 `/relay`；全局每分钟 150 次、并发 48 的上限，防止公网站点的突发流量连累这台共用 IP。
- **`/relay?url=…`**：只为 `search.yahoo.co.jp/search` 这一条白名单规则服务（HTTPS、无端口、无用户信息），由 VPS 的地址去取页面、把正文交回 Worker 解析。Cloudflare 的网络会被 Yahoo! JAPAN 拒绝，所以这条必须由 VPS 出面。
- **Cloudflare Tunnel**：`cloudflared tunnel run` 用 `TUNNEL_TOKEN`；隧道主机名（`s-api.xmzf.space`）指向 `http://127.0.0.1:8081`。VPS 只发起出站连接。
- systemd 单元设置了 `Nice=10`、`MemoryHigh` / `MemoryMax`（SearXNG 300M/450M，网关 96M，隧道 128M），给共用机器的其它服务让路。

## HTTP API

| 方法与路径 | 说明 |
| --- | --- |
| `POST /api/search` | 请求体 `{ q, v?, w?, s?, p?, m?, safe?, lang? }`；响应是 NDJSON 流，每行一个事件：`intent` → 若干 `found` / `lane` → `meta` → `done`（出错时为 `error`）。要求同源（`Origin` 与站点一致），每 IP 每分钟 10 次 |
| `GET /api/suggest?q=&lang=` | 搜索建议：优先 Google suggest，失败时用 VPS 的 `/autocompleter`；缓存 6 小时 |
| `GET /api/favicon?host=` | 站点图标（DuckDuckGo 图标服务 → Google s2），失败 404，页面回退为首字母头像 |
| `GET /api/image?url=` | 只代理 `upload.wikimedia.org`、`thumb.wikimedia.org`、`i.ytimg.com`、`img.youtube.com` 图片（其余主机一律 404，不是开放代理） |
| `GET /api/config` | 部署能力：判官模式、可用模型、各来源是否可用（不含任何密钥） |
| `GET /api/me` | 当前热土登录状态：`{ authenticated, user }`，`no-store` |
| `GET /auth/login?next=` | 开始热土账号登录，302 到 `authlogin.rengine.top` |
| `GET /auth/callback` | 热土登录回调：校验 state、换 token、签发会话 Cookie 后跳回 `next` |
| `POST /auth/logout` | 退出登录，清会话 Cookie（要求同源） |
| `GET /healthz` | `{ ok: true, colo }` |

## 设计实现

- **颜色**：`scripts/tokens.mjs` 在 CIELAB 里生成色调调色板（亮度即 L*；色度按 Material 自身调色板校准的 HCT→CIELAB 比率换算，再二分回缩到 sRGB 色域内），套用 TONAL_SPOT（主色、次色、第三色偏移 60°、近中性表面、标准红色误差色），品牌主色/次色比默认更鲜艳一些。输出 `web/styles/tokens.css`：亮色在 `:root`，暗色在 `prefers-color-scheme: dark` 与 `data-theme="dark"` 两个块里，并包含状态层颜色和搜索框的焦点环颜色。
- **字体**：只有系统字体栈（Windows 的 Segoe UI / Microsoft YaHei UI，macOS 的 PingFang，Android 的默认中文），不请求任何外部字体。
- **图标**：`scripts/icons.mjs` 从 `@material-symbols/svg-400` 抽出 44 个圆角图标的路径写进 `web/icons.ts`，`<Icon>` 以内联 SVG 渲染。
- **标志**：V 取自提供的图形，裁去留白后存为 `public/v-mark.png`（透明 PNG），直接嵌在字标里当作 “vAI” 的 v，不再有单独的图标；`public/favicon.png`、`apple-touch-icon.png`、`icon-192.png`、`icon-512.png` 都由同一张图生成。
- **首页** 居中的字标下是 64px 高的搜索框，窄屏下为 56px。默认每次进入首页随机展示一张内置 WebP 静态壁纸（自然风景与抽象艺术各 6 张），进入后稳定显示。整屏为新默认，也可保留底部景观布局。草原循环视频仅在设置中手动选择时播放，省流、弱网或 5 秒内未开始播放时使用静态草原图。
- **背景设置**（设置面板）：随机壁纸、自然风景、抽象艺术、草原视频（手动）、本机图片。上传图片 ≤20 MB，浏览器解码单帧并缩放后存入本机 IndexedDB。背景偏好与布局暂存 localStorage，未来账号同步的接手说明见 [docs/home-backgrounds.md](docs/home-backgrounds.md)。
- **响应头**：`scripts/headers.mjs` 生成 `public/_headers`，其中 Content-Security-Policy 只放行一段内联脚本——`index.html` 里首帧前应用已保存主题的那一行——用它的 SHA-256 哈希放行，哈希由脚本从 `index.html` 现算，两者不会漂移。Worker 为所有动态响应再加 `nosniff`、`Referrer-Policy`、`X-Frame-Options`、`Permissions-Policy`、`COOP`。
- **无障碍**：语义化地标与标签、搜索框 combobox + listbox 键盘导航（↑/↓/Enter/Esc）、`/` 聚焦搜索框、可见焦点环、`prefers-reduced-motion` 下关闭动画。

## 测试

```sh
pnpm test
```

单元测试（`node --test` 直接跑 TypeScript），全部模拟 `fetch`：文本与时间解析、Yahoo! JAPAN 页面解析、Brave 链接还原（302 与“即将跳转”页两种形态）、SearXNG 结果映射（含 Bing、Stack Overflow、crates.io 等各站字段）、排序/聚类/合并/稳定序、启发式判官与回退、请求校验与筛选约束、判官配置与模型选择、缓存去重、AI 历史/追问、Turnstile 突发验证与一次性凭证兑换、静态壁纸分类/弱网视频回落/本地图片校验，以及用假后端跑完整流式管线的顺序与缓存测试。

## 隐私

- Workers 的可观测性关闭了逐次请求日志（`invocationLogs: false`），并抹去请求 URL 里的查询词（`redactQueryString: true`）。
- 搜索使用内存与边缘缓存加速重复查询；AI 限额用 D1 存按 IP 哈希的每日/每分钟计数与全站生成计数（不存原始 IP），短期人机验证凭证只存摘要；AI 答案存 KV 供跨用户复用。登录是可选的：使用热土账号时只保存一个 HMAC 签名的 HttpOnly 会话 Cookie（不保存密码，用户 access_token 不落盘），退出即清除。
- 主题、语言偏好、背景选择（含仅存本机 IndexedDB 的自定义背景）和 AI 对话历史保存在浏览器本地（历史可按访客与热土账号分开，可关闭、删除或清空）；前端不加载任何第三方脚本，只有触发人机验证时才加载 Cloudflare Turnstile 脚本。

## 已知限制

- 这些来源是公开站点而不是付费接口，都会按 IP 限流：DuckDuckGo 偶尔弹出验证（“暂时限制了访问”）、Brave 偶尔 429，此时相应来源会缺席，页面底部如实说明，其余来源照常工作。Brave Search 的搜索结果改为加密跳转链接后，链接还原依赖它的跳转端点，最多还原 10 条/次。
- Bing 网页搜索、Google、Startpage、Qwant、Mojeek 从这台 VPS 实测定向到本项目的网络均被拒绝，因此没有启用（`deploy/vps/settings.yml` 里保留了停用条目与原因，方便日后复测）。
- 翻页对 Yahoo! JAPAN 与 SearXNG 来源有效；深层页面的结果质量取决于引擎本身。
- 结果中的链接、图片和视频属于各自网站；本站只提供索引与跳转。

## 许可与致谢

本项目以 MIT 许可发布，见 [LICENSE](LICENSE)。

- [Jev Search](https://github.com/superagents-lab/jev-search)：搜索管线、排序与判官层设计及部分代码，MIT，Copyright © 2026 Search1API。
- [SearXNG](https://github.com/searxng/searxng)：以独立进程部署在 VPS 上，AGPL-3.0。
- [Material Symbols](https://fonts.google.com/icons)：界面图标，Apache-2.0。
- [Preact](https://preactjs.com)：前端框架，MIT。
