/**
 * Everything the interface says, in its two languages. Chinese first because
 * that is who it is built for; English is also the fallback for everyone else.
 *
 * `{name}` in a message is filled from the variables passed to `t()`.
 */
export type Lang = "zh-CN" | "en";

interface Message {
	"zh-CN": string;
	en: string;
}

const M = {
	"app.name": { "zh-CN": "vAI Search", en: "vAI Search" },
	"app.title": { "zh-CN": "vAI Search - 免费、多引擎、不追踪的搜索", en: "vAI Search - free, many engines, no tracking" },
	"app.title.search": { "zh-CN": "{q} - vAI Search", en: "{q} - vAI Search" },

	"search.placeholder": { "zh-CN": "搜索或输入问题", en: "Search or ask" },
	"search.scope": { "zh-CN": "搜索{category}", en: "Search {category}" },
	"search.ai": { "zh-CN": "向 AI 提问", en: "Ask AI" },
	"search.category": { "zh-CN": "搜索类别", en: "Search category" },
	"search.label": { "zh-CN": "搜索", en: "Search" },
	"search.clear": { "zh-CN": "清空搜索框", en: "Clear the search box" },
	"search.suggestions": { "zh-CN": "搜索建议", en: "Search suggestions" },
	"search.hint": { "zh-CN": "按 / 可直接输入", en: "Press / to type" },

	"tab.ai": { "zh-CN": "AI 模式", en: "AI Mode" },
	"tab.all": { "zh-CN": "全部", en: "All" },
	"tab.web": { "zh-CN": "网页", en: "Web" },
	"tab.news": { "zh-CN": "资讯", en: "News" },
	"tab.images": { "zh-CN": "图片", en: "Images" },
	"tab.videos": { "zh-CN": "视频", en: "Videos" },
	"tab.scholar": { "zh-CN": "学术", en: "Scholar" },
	"tab.code": { "zh-CN": "代码", en: "Code" },

	"tools.open": { "zh-CN": "筛选", en: "Filters" },
	"tools.time": { "zh-CN": "时间", en: "Time" },
	"tools.sort": { "zh-CN": "排序", en: "Sort" },
	"tools.sources": { "zh-CN": "来源", en: "Sources" },
	"tools.close": { "zh-CN": "关闭筛选", en: "Close filters" },
	"tools.current": { "zh-CN": "本次搜索使用了 {names}", en: "Used in this search: {names}" },
	"tools.auto": { "zh-CN": "自动选择", en: "Automatic" },
	"tools.apply": { "zh-CN": "应用", en: "Apply" },
	"tools.reset": { "zh-CN": "重置", en: "Reset" },
	"tools.selected": { "zh-CN": "已选 {n} 个来源", en: "{n} selected" },
	"tools.date.from": { "zh-CN": "开始日期", en: "Start date" },
	"tools.date.to": { "zh-CN": "结束日期", en: "End date" },
	"tools.date.invalid": { "zh-CN": "请输入有效日期，开始日期不能晚于结束日期。", en: "Enter valid dates with the start on or before the end." },
	"tools.safe": { "zh-CN": "安全搜索", en: "SafeSearch" },
	"tools.safe.0": { "zh-CN": "关闭", en: "Off" },
	"tools.safe.1": { "zh-CN": "适度", en: "Moderate" },
	"tools.safe.2": { "zh-CN": "严格", en: "Strict" },
	"tools.safe.hint": { "zh-CN": "启用后只查询支持安全搜索的来源。", en: "Search runs only on sources that support SafeSearch." },
	"window.any": { "zh-CN": "不限时间", en: "Any time" },
	"window.day": { "zh-CN": "24 小时内", en: "Past 24 hours" },
	"window.week": { "zh-CN": "一周内", en: "Past week" },
	"window.month": { "zh-CN": "一月内", en: "Past month" },
	"window.year": { "zh-CN": "一年内", en: "Past year" },
	"sort.best": { "zh-CN": "最相关", en: "Best match" },
	"sort.newest": { "zh-CN": "最新", en: "Newest" },

	"status.searching": { "zh-CN": "正在搜索…", en: "Searching…" },
	"status.summary": { "zh-CN": "找到 {n} 条结果 · 用时 {s} 秒 · {sources} 个来源", en: "About {n} results in {s} seconds from {sources} sources" },
	"status.empty": { "zh-CN": "没有找到与“{q}”相关的结果", en: "Nothing found for “{q}”" },
	"status.empty.hint": { "zh-CN": "试试换个说法、减少关键词，或把时间范围放宽。", en: "Try other words, fewer keywords or a wider time range." },
	"status.error.rate": { "zh-CN": "搜索得太快了，请一分钟后再试。", en: "That was a little too fast. Try again in a minute." },
	"status.error.server": { "zh-CN": "搜索服务出了点问题，请稍后重试。", en: "The search service ran into a problem. Please try again." },
	"status.error.network": { "zh-CN": "连不上搜索服务，请检查网络后重试。", en: "The search service could not be reached. Check your connection and try again." },
	"status.error.verification": { "zh-CN": "完成验证后即可继续搜索。", en: "Complete verification to continue searching." },
	"status.retry": { "zh-CN": "重试", en: "Try again" },
	"status.hidden": { "zh-CN": "显示 {n} 条相关性较低的结果", en: "Show {n} less relevant results" },

	"verification.title": { "zh-CN": "验证后继续搜索", en: "Verify to continue searching" },
	"verification.description": { "zh-CN": "这段时间的请求较多。完成验证后，会继续刚才的操作。", en: "We received several requests in a short time. Your search will resume after verification." },
	"verification.loading": { "zh-CN": "正在加载验证…", en: "Loading verification…" },
	"verification.checking": { "zh-CN": "正在确认验证结果…", en: "Checking verification…" },
	"verification.error": { "zh-CN": "验证未完成，请重试。", en: "Verification could not be completed. Please try again." },
	"verification.limited": { "zh-CN": "尝试次数较多，请一分钟后重试。", en: "Too many attempts. Try again in a minute." },
	"verification.cancel": { "zh-CN": "取消", en: "Cancel" },

	"lane.silent": { "zh-CN": "{source} 这次没有应答", en: "{source} did not answer this time" },
	"lane.silent.blocked": { "zh-CN": "{source} 暂时限制了访问", en: "{source} is limiting requests for now" },
	"lane.silent.timeout": { "zh-CN": "{source} 响应超时", en: "{source} timed out" },
	"lane.silent.unavailable": { "zh-CN": "{source} 暂时不可用", en: "{source} is unavailable right now" },

	"results.didYouMean": { "zh-CN": "你要找的是不是：", en: "Did you mean:" },
	"results.related": { "zh-CN": "相关搜索", en: "People also search for" },
	"results.more": { "zh-CN": "更多", en: "More" },
	"results.engines": { "zh-CN": "{n} 个引擎都找到了这一条", en: "Found by {n} engines" },
	"section.news": { "zh-CN": "资讯", en: "News" },
	"section.images": { "zh-CN": "图片", en: "Images" },
	"section.videos": { "zh-CN": "视频", en: "Videos" },

	"result.visit": { "zh-CN": "访问 {site}", en: "Visit {site}" },
	"image.previous": { "zh-CN": "上一张图片", en: "Previous image" },
	"image.next": { "zh-CN": "下一张图片", en: "Next image" },
	"image.close": { "zh-CN": "关闭预览", en: "Close preview" },
	"result.openPage": { "zh-CN": "打开来源页面", en: "Open the page" },
	"result.openOriginal": { "zh-CN": "查看原图", en: "Open the original image" },
	"result.imageFailed": { "zh-CN": "图片无法显示", en: "The image could not be shown" },
	"result.stars": { "zh-CN": "{n} 星", en: "{n} stars" },
	"result.forks": { "zh-CN": "{n} 个分支", en: "{n} forks" },
	"result.downloads": { "zh-CN": "每月下载 {n}", en: "{n} downloads a month" },
	"result.views": { "zh-CN": "{n} 次观看", en: "{n} views" },
	"result.updated": { "zh-CN": "更新于 {date}", en: "Updated {date}" },
	"result.version": { "zh-CN": "版本 {v}", en: "Version {v}" },
	"result.points": { "zh-CN": "{n} 赞", en: "{n} points" },
	"result.comments": { "zh-CN": "{n} 评论", en: "{n} comments" },

	"pager.previous": { "zh-CN": "上一页", en: "Previous page" },
	"pager.next": { "zh-CN": "下一页", en: "Next page" },
	"pager.page": { "zh-CN": "第 {n} 页", en: "Page {n}" },

	"knowledge.title": { "zh-CN": "知识面板", en: "Knowledge panel" },
	"knowledge.source": { "zh-CN": "查看来源", en: "See the source" },
	"knowledge.about": { "zh-CN": "简介", en: "About" },
	"knowledge.more": { "zh-CN": "了解更多", en: "Show more" },
	"knowledge.related": { "zh-CN": "用户还搜索了", en: "People also search for" },
	"knowledge.picture": { "zh-CN": "第 {n} 张图片", en: "Picture {n}" },
	"knowledge.from": { "zh-CN": "来源：{name}", en: "From {name}" },
	"knowledge.wikipedia": { "zh-CN": "维基百科", en: "Wikipedia" },

	"result.sitelinks": { "zh-CN": "{site} 的站内链接", en: "Pages on {site}" },
	"result.siteMore": { "zh-CN": "{site} 站内的更多信息", en: "More from {site}" },
	"rail.title": { "zh-CN": "相关内容", en: "Related content" },

	"ai.badge": { "zh-CN": "AI 概览", en: "AI overview" },
	"ai.expand": { "zh-CN": "展开", en: "Show more" },
	"ai.collapse": { "zh-CN": "收起", en: "Show less" },
	"ai.copy": { "zh-CN": "复制回答", en: "Copy answer" },
	"ai.copied": { "zh-CN": "已复制", en: "Copied" },
	"ai.copyFailed": { "zh-CN": "复制失败，请手动选择文字", en: "Copy failed. Select the text to copy it." },
	"ai.sourceCount": { "zh-CN": "来源 · {n}", en: "Sources · {n}" },
	"ai.citations": { "zh-CN": "引用", en: "Sources" },
	"ai.thinking": { "zh-CN": "正在检索并整理答案…", en: "Searching and writing an answer…" },
	"ai.thinking.progress": { "zh-CN": "已收到 {done}/{total} 个来源", en: "{done} of {total} sources answered" },
	"ai.insufficient": { "zh-CN": "没有找到足够的资料来回答这个问题", en: "There are not enough sources to answer this" },
	"ai.insufficient.hint": { "zh-CN": "可以换个说法，或者先看看普通搜索结果。", en: "Try other words, or look at the regular results first." },
	"ai.failed": { "zh-CN": "AI 回答暂时不可用", en: "The AI answer is unavailable right now" },
	"ai.failed.hint": { "zh-CN": "请稍后重试，或者查看普通搜索结果。", en: "Try again in a moment, or look at the regular results." },
	"ai.limited": { "zh-CN": "今日 AI 生成次数已达上限", en: "Today's AI generation limit is reached" },
	"ai.limited.hint": { "zh-CN": "请明天再试，或者先看看普通搜索结果。", en: "Try again tomorrow, or look at the regular results." },
	"ai.disclaimer": { "zh-CN": "AI 生成的回答可能不准确，请核对引用来源。", en: "AI-written answers can be wrong. Check the cited sources." },
	"ai.viewResults": { "zh-CN": "查看全部结果", en: "View all results" },
	"ai.followup.placeholder": { "zh-CN": "继续追问…", en: "Ask a follow-up…" },
	"ai.followup.label": { "zh-CN": "追问", en: "Follow-up question" },
	"ai.followup.send": { "zh-CN": "发送", en: "Send" },
	"ai.history.open": { "zh-CN": "AI 历史", en: "AI history" },
	"ai.history.local": { "zh-CN": "对话和引用仅保存在当前浏览器。访客和各热土账号分别管理历史。", en: "Chats and citations stay in this browser. Guests and each REngine account have separate histories." },
	"ai.history.save": { "zh-CN": "保存 AI 对话", en: "Save AI conversations" },
	"ai.history.empty": { "zh-CN": "这里还没有保存的对话。", en: "There are no saved conversations yet." },
	"ai.history.delete": { "zh-CN": "删除", en: "Delete" },
	"ai.history.clear": { "zh-CN": "清空历史", en: "Clear history" },
	"ai.history.confirm": { "zh-CN": "确认清空", en: "Confirm clear history" },
	"ai.history.new": { "zh-CN": "新对话", en: "New chat" },
	"ai.history.missing": { "zh-CN": "当前身份下找不到这段本机对话，请检查登录状态或开始新对话。", en: "This local chat is unavailable. Check your sign-in or start a new chat." },
	"ai.history.storageError": { "zh-CN": "浏览器存储不可用或空间不足。", en: "Browser storage is unavailable or full." },

	"settings.open": { "zh-CN": "设置", en: "Settings" },

	"auth.signIn": { "zh-CN": "登录", en: "Sign in" },
	"auth.signOut": { "zh-CN": "退出登录", en: "Sign out" },
	"auth.account": { "zh-CN": "热土账号", en: "REngine account" },
	"auth.provider": { "zh-CN": "已使用热土账号登录", en: "Signed in with REngine" },
	"auth.pageTitle": { "zh-CN": "登录 - vAI Search", en: "Sign in - vAI Search" },
	"auth.title": { "zh-CN": "登录", en: "Sign in" },
	"auth.signedInTitle": { "zh-CN": "已登录", en: "You're signed in" },
	"auth.subtitle": { "zh-CN": "使用您的热土账号继续前往 vAI Search", en: "Continue to vAI Search with your REngine account" },
	"auth.withRengine": { "zh-CN": "使用热土账号登录", en: "Sign in with REngine" },
	"auth.note": {
		"zh-CN": "登录由热土引擎统一身份提供，vAI Search 不会接触您的密码。",
		en: "Sign-in is handled by REngine's unified identity; vAI Search never sees your password.",
	},
	"auth.error": { "zh-CN": "登录没有完成，请重试。", en: "Sign-in did not complete. Please try again." },
	"auth.back": { "zh-CN": "返回搜索", en: "Back to search" },
	"auth.continue": { "zh-CN": "继续使用 vAI Search", en: "Continue to vAI Search" },
	"auth.loading": { "zh-CN": "正在检查登录状态…", en: "Checking your sign-in…" },
	"settings.appearance": { "zh-CN": "外观", en: "Appearance" },
	"settings.language": { "zh-CN": "语言", en: "Language" },
	"theme.system": { "zh-CN": "跟随系统", en: "System" },
	"theme.light": { "zh-CN": "浅色", en: "Light" },
	"theme.dark": { "zh-CN": "深色", en: "Dark" },
	"settings.background": { "zh-CN": "背景", en: "Background" },
	"settings.backgroundLayout": { "zh-CN": "背景范围", en: "Background size" },
	"background.layout.landscape": { "zh-CN": "底部景观", en: "Bottom strip" },
	"background.layout.full": { "zh-CN": "整屏", en: "Full screen" },
	"background.auto": { "zh-CN": "随机壁纸", en: "Random wallpaper" },
	"background.nature": { "zh-CN": "自然风景", en: "Nature" },
	"background.abstract": { "zh-CN": "抽象艺术", en: "Abstract art" },
	"background.meadow": { "zh-CN": "草原视频（手动）", en: "Meadow video (manual)" },
	"background.auto.note": { "zh-CN": "首页自动选用静态壁纸，视频仅在手动选择后播放。", en: "The homepage picks a still wallpaper automatically. Video plays only when selected." },
	"background.custom": { "zh-CN": "本机图片", en: "Local image" },
	"background.custom.choose": { "zh-CN": "选择图片", en: "Choose an image" },
	"background.custom.replace": { "zh-CN": "更换", en: "Replace" },
	"background.custom.remove": { "zh-CN": "移除", en: "Remove" },
	"background.custom.note": { "zh-CN": "自定义图片只保存在本机。", en: "Custom images stay on this device." },
	"background.custom.type": { "zh-CN": "请选择浏览器支持的有效图片。", en: "Choose a valid, supported image." },
	"background.custom.size": { "zh-CN": "图片大小不能超过 20 MB。", en: "Images must be 20 MB or smaller." },
	"background.custom.storage": { "zh-CN": "无法更新本机图片，请检查浏览器存储。", en: "Could not update the image. Check browser storage." },

	"holiday.snow.add": { "zh-CN": "堆一个雪球", en: "Add a snowball" },
	"holiday.snow.reset": { "zh-CN": "重新堆雪人", en: "Build another snowman" },
	"holiday.snow.progress": { "zh-CN": "已堆 {count} 个雪球，共需 3 个。", en: "{count} of 3 snowballs stacked." },
	"holiday.snow.complete": { "zh-CN": "雪人堆好了！", en: "Your snowman is ready!" },

	"footer.about": { "zh-CN": "关于", en: "About" },
	"footer.privacy": { "zh-CN": "搜索不被记录", en: "Searches are not logged" },
	"footer.engines": { "zh-CN": "结果来自 Yahoo! JAPAN、DuckDuckGo、Brave、Bing、Wikipedia、YouTube、arXiv、GitHub 等免费来源", en: "Results from free sources such as Yahoo! JAPAN, DuckDuckGo, Brave, Bing, Wikipedia, YouTube, arXiv and GitHub" },
	"footer.by": { "zh-CN": "由 XMZF Studio 提供", en: "By XMZF Studio" },

	"about.title": { "zh-CN": "关于 vAI Search", en: "About vAI Search" },
	"about.back": { "zh-CN": "返回搜索", en: "Back to search" },
	"about.what.title": { "zh-CN": "它是什么", en: "What it is" },
	"about.what.body": {
		"zh-CN":
			"vAI Search 把许多免费的搜索引擎汇成一次搜索：你输入一句话，它判断你想找什么，同时去合适的来源取回结果，去重、排序后按谷歌式的版面呈现。它运行在 Cloudflare Workers 上，世界任何地方都能打开，中国大陆也可以直接访问。",
		en: "vAI Search brings many free search engines together behind one box. You type a request; it works out what you are after, asks the right sources at once, removes duplicates, ranks what came back and shows it in a Google-style layout. It runs on Cloudflare Workers, so it opens from anywhere, mainland China included.",
	},
	"about.sources.title": { "zh-CN": "结果从哪里来", en: "Where results come from" },
	"about.sources.body": {
		"zh-CN":
			"全部是免费、无需密钥、不是中国大陆厂商的搜索引擎：网页来自 Yahoo! JAPAN、DuckDuckGo 和 Brave；资讯来自 Bing News；图片来自 Bing 图片、Openverse 和 Wikimedia Commons；视频来自 YouTube 和 Bing 视频；论文来自 arXiv、Crossref、Semantic Scholar、OpenAlex 与 Europe PMC；代码来自 GitHub、Stack Overflow、MDN、npm 和 crates.io。没有任何一家国内搜索引擎参与其中。搜到人物、机构、地方等条目时，结果上方的知识卡取自 Wikipedia 与 Wikidata 的公开资料。",
		en: "All of them free, none needing a key, none run by a mainland Chinese company: web pages from Yahoo! JAPAN, DuckDuckGo and Brave; news from Bing News; images from Bing Images, Openverse and Wikimedia Commons; videos from YouTube and Bing Videos; papers from arXiv, Crossref, Semantic Scholar, OpenAlex and Europe PMC; code from GitHub, Stack Overflow, MDN, npm and crates.io. When a search is about a person, an organisation or a place, the knowledge card above the results is built from public Wikipedia and Wikidata data.",
	},
	"about.privacy.title": { "zh-CN": "隐私", en: "Privacy" },
	"about.privacy.body": {
		"zh-CN":
			"我们使用内存和边缘缓存加速重复查询，不写入数据库，不做用户画像。可选登录使用热土账号时只保存一个签名的会话 Cookie（不保存密码），退出即清除。AI 历史只保存在当前浏览器，可以关闭、单独删除或清空；追问时浏览器会把近期对话发给 AI 参考。异常频率的请求可能需要通过 Cloudflare 人机验证，验证状态会短暂保存在浏览器。Workers 日志关闭了逐次请求记录并抹去网址里的查询词。外观、语言等设置只保存在你自己的设备上。",
		en: "Memory and edge caches speed up repeated queries; nothing is written to a database and there are no profiles. Optional REngine sign-in keeps only a signed session cookie (never your password), cleared on sign-out. AI history stays in this browser and can be paused, deleted, or cleared, and recent turns are sent with a follow-up. Unusually frequent requests may require Cloudflare verification, which briefly keeps a pass in the browser. Workers' logs omit search terms from URLs. Your settings (appearance, language) stay on your own device.",
	},
	"about.limits.title": { "zh-CN": "已知限制", en: "Known limits" },
	"about.limits.body": {
		"zh-CN":
			"这些来源是公开站点而非付费接口，偶尔会限制访问频率，这时相应的来源会暂时没有结果，页面会如实说明，其余来源照常工作。结果里的链接、图片和视频属于各自的网站。",
		en: "These sources are public sites rather than paid APIs, so now and then one limits how often it can be asked. That source then returns nothing for a while, the page says so, and the others carry on. Links, images and videos in the results belong to their own sites.",
	},
	"about.credits.title": { "zh-CN": "致谢", en: "Credits" },
	"about.credits.body": {
		"zh-CN":
			"搜索管线的思路与部分代码来自开源项目 Jev Search（MIT 许可，Copyright © 2026 Search1API）；部分来源由自建的 SearXNG（AGPL-3.0）提供；界面图标来自 Material Symbols（Apache-2.0）。",
		en: "The search pipeline follows the open-source Jev Search, with parts of its code (MIT License, Copyright © 2026 Search1API); some sources are served by a self-hosted SearXNG (AGPL-3.0); interface icons are Material Symbols (Apache-2.0).",
	},

	"age.now": { "zh-CN": "刚刚", en: "just now" },
	"age.hours": { "zh-CN": "{n} 小时前", en: "{n} hours ago" },
	"age.hour": { "zh-CN": "1 小时前", en: "1 hour ago" },
	"age.days": { "zh-CN": "{n} 天前", en: "{n} days ago" },
	"age.day": { "zh-CN": "1 天前", en: "1 day ago" },
} satisfies Record<string, Message>;

export type MessageKey = keyof typeof M;

/** The message for `key` in `lang`, with its `{placeholders}` filled. */
export function translate(lang: Lang, key: MessageKey, vars: Record<string, string | number> = {}): string {
	let text: string = M[key][lang];
	for (const [name, value] of Object.entries(vars)) text = text.replaceAll(`{${name}}`, String(value));
	return text;
}
