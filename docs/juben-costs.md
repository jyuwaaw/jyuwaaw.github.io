# 入戏帖的成本与容量

2026 年 12 月 30 日核对。以下用美元标准价、每月 30 天估算，未含税、折扣或地区加价。没有调用付费 API 试算。

**试用配置为每个公网 IP 每天最多申请 10 张重绘，全站每天 30 张。** 如果一车重绘 1–2 次，全站每天可覆盖约 15–30 车。只用现成底图、写好的文案和本地排版，不消耗生成额度。想把每月绘图费控制在约 13 美元时，可以先把全站调到每天 10 张，但一个 IP 就可能用完当天的份额。[前端流程](../src/components/juben/Studio.jsx) · [海报排版](../src/components/juben/poster.js)

## 单张和月度预算

[生成接口](../workers/homescreen/juben.mjs)用 `gpt-image-2.6-flare`，每次生成一张 1104 × 1472、`medium` 的 JPEG。按[官方图片计价器](https://developers.openai.com/api/docs/guides/image-generation#calculating-costs)选择 GPT-Image-2.6 和上述参数，预计输出 1,294 个图像 token。标准价每百万图像输出 token 30 美元，每百万文本输入 token 5 美元。[模型定价](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare)

只发文字提示时，单张费用约为 `(1,294 × 30 + 提示词 token 数 × 5) ÷ 1,000,000`。假设提示词为 300 个 token，约 **$0.04032／张**，其中图像输出 $0.03882。下表按每天用完额度计算。

| 全站每日上限 | 每月最多重绘 | 每日绘图估算 | 每月绘图估算 |
| --- | ---: | ---: | ---: |
| 10 张 | 300 张 | $0.40 | $12.10 |
| 30 张 | 900 张 | $1.21 | $36.29 |

次数上限不能保证账单金额。换模型、尺寸或提示词长度后，应按账单和响应的 `usage` 重新校准。若以后按同一 API 规格一次性补 50 或 100 张底图，不计挑图重画，约需 $2.02 或 $4.03。这是补图库的估算，与本次制作方式无关。[图像费用说明](https://developers.openai.com/api/docs/guides/image-generation#calculating-costs)

## 文案和联网查询

按 [GPT-5.4 mini 标准价格](https://developers.openai.com/api/docs/models/gpt-5.4-mini)，每百万输入和输出 token 分别为 $0.75 和 $4.50。每次 `web_search` 工具调用另收 $0.01，检索内容也计入模型输入。[工具价格](https://developers.openai.com/api/docs/pricing#tools) · [查询实现](../workers/homescreen/juben.mjs)

| 假设用量 | 每次估算 |
| --- | ---: |
| 只改写文案，1,200 输入、600 输出 token | $0.0036 |
| 查询新本并写稿，含检索内容共 12,000 输入、2,000 输出 token，搜索两次 | $0.0380 |

举例，每天 24 次改写、6 次联网写稿，30 天文案和搜索约 $9.43。再加每天 10 或 30 张重绘，合计约 **$21.53 或 $45.72／月**。如果每天的 30 次文案都走两次搜索，再加 30 张图，按同样的 token 假设约 **$70.49／月**。这些是用量情景，实际开销取决于多少人沿用预设、请求改稿或查新本。

## 限流与托管

- 分钟级限流适合拦截突发请求。Cloudflare 的计数按节点运行，允许短时超出。用 D1 在请求模型前检查访客和全站的每日次数，文案与绘图分别计数。以 UTC 日为界。访客按公网 IPv4 或 IPv6 的 /64 识别，共用网络的人会共用额度。[Cloudflare 限流精度](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/#accuracy) · [请求处理](../workers/homescreen/index.mjs) · [访客标识](../workers/homescreen/transcribe.mjs) · [每日计数](../workers/homescreen/juben-limits.mjs) · [配额配置](../workers/homescreen/wrangler.jsonc)
- 托管费用需按账号总用量单算。Cloudflare 免费套餐每天含 10 万次 Worker 请求，D1 每天含 500 万行读取、10 万行写入，另有 CPU 和存储限制。上线后可按被拒请求和实际重绘量决定是否调额。[Workers 计费](https://developers.cloudflare.com/workers/platform/pricing/) · [D1 计费](https://developers.cloudflare.com/d1/platform/pricing/)
- GitHub Pages 建议源仓库控制在 1 GB 内，发布站点最多 1 GB，月带宽软上限为 100 GB。优先将压缩后的 WebP 放入仓库，保留按需加载，原始大图和访客导出的 PNG 留在仓库外。检查容量时分开看 Git 历史与实际上传的 `dist/`，并在每次扩库后重新测量。[Pages 限制](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) · [仓库限制](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits) · [部署流程](../.github/workflows/deploy.yml)

## 这批图片实际有多大

2026 年 12 月 30 日按文件字节数统计。下表的 MB 取十进制。离线版和 PNG 样张放在站点仓库以外。

| 内容 | 实测体积 |
| --- | ---: |
| 83 张无字底图，最大单张约 356 KB | 15.03 MB |
| 83 张对应缩略图 | 0.25 MB |
| 图片合计 | **15.29 MB** |
| 56 份按本加载的 JSON，包括角色稿和资料链接 | 0.67 MB |
| 整个 `dist/juben/` 目录，另有共享脚本与样式 | 16.03 MB |
| 全站构建后的 `dist/` | 462.68 MB |
| 当前工作树，含本次新增且未被 Git 忽略的文件 | 293.08 MB |

当前 Git 对象约 255.45 MiB，尚未计入未提交的新图。按这批图的均值估算，再扩到合计 100 个本，新增 44 张主图及缩略图约 8.1 MB。如果每本都新加三张，约 24.3 MB。这个规模可以继续放在当前仓库。避免频繁替换大张二进制图片，历史版本会占用空间。以后再根据流量和版本增长决定是否分离到对象存储。

## 十张够不够

当前的 10 次按同一公网 IPv4 或 IPv6 的 /64 统计。按一车要求 1–2 次新画面算，一个网络一天能覆盖约 5–10 车。如果一车只用现成图，勾选多少角色、切几次图、下载几份都不扣额度。多人同店共用 Wi-Fi 时可能较早触顶。全站额外设 30 张，避免访问者变多后费用无限增长。上线后可以先看一周内实际绘图量以及返回 429 的频率，再调整。这里没有用实际站点流量推算需求。

- 现有 Worker 还设了每个网络每分钟 5 次的突发保护。每日文案额度包括带检索的首次创作以及后续改写，每网络 10 次、全站 30 次，独立于绘图。海报页只在重绘触发每日上限时弹出提示，告知额度已用完和重置时间。
- 每次在调用模型前预占一次。触发任一每日上限时两个计数都不会增加。外部调用失败也可能计入本日尝试，避免超时重试导致费用失控。UTC 零点刷新。访客只保留按日生成的网络摘要，既有每日清理任务会删掉往日访客计数。
- 本地模拟器验证时单独放宽分钟限制，以核对每日限制。三个不同 IP 各并发 15 次，D1 中分别使用 10、10、10 次，全站 30 次，额外一个 IP 仍被拒绝，独立的改写请求能通过。模型响应由本地模拟，未产生付费模型请求。开发预览使用进程内计数，重启会清空，正式 Worker 使用 D1。
