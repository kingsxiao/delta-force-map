// keycards.js — 刷卡点静态数据（独立刷卡点页 KeycardSpotsView 消费）
//
// 「刷卡点」指房卡（门禁卡、钥匙卡）作为物资直接刷新在桌面、前台、吧台等开放位置，
// 捡到卡之后可以再去开对应的门。它和「房卡房间」（拿卡去开的门）是两回事。
//
// 坐标 x / y 是相对底图宽高的归一化值（0～1），底图在 public/keycards/<slug>.jpg：
// 取自官方地图工具最高层级瓦片拼接后裁剪缩放，最长边 1600px（2026-12-24 抓取）。
// 点位坐标统一先换算到官方整图像素再落到本站底图，三类来源：
//   · 零号大坝、巴克什、航天基地与 AZ3 的后两个点：游民互动地图「露天房卡」图层的坐标，
//     与官方底图配准换算，配准误差在 1 像素以内，标到具体位置（approx 不标）。
//   · AZ3 的前四个点：游民把多楼层建筑标在主图外的小窗平面图里，无法直接换算，
//     按官方地图工具的区域与容器坐标落到对应建筑上（approx: true）。
//   · 长弓溪谷、潮汐监狱：按攻略描述对照官方地图工具的区域与容器坐标落图，
//     能对上具体容器的不标 approx，只能对到建筑的标 approx: true。
// 游民星空整站只有四张图，长弓溪谷与潮汐监狱的点位来自公开攻略（见 KEYCARD_MAPS.sources）。
//
// 截图：每个点位配游戏内第一视角截图，文件在 public/keycards/shots/<地图>-<点位序号>-<第几张>.jpg
// （2026-12-24 收集，宽度超过 1280 的等比缩到 1280）。来源两类：
//   · 带 gs 的点位：游民互动地图上该点位附带的截图（玩家投稿），同一点位多张时先近景后远景；
//   · 其余点位：公开攻略文章的配图，逐张在 shotSrc 里写明出处。

/** 地图清单与底图尺寸（顺序与每日密码页一致） */
export const KEYCARD_MAPS = [
  { slug: 'linghaodaba', name: '零号大坝', w: 1600, h: 1187, gsMap: { id: 143, catalog: 6107 } },
  {
    slug: 'changgongxigu', name: '长弓溪谷', w: 1600, h: 1309,
    note: '长弓溪谷 2.0（S11）版本；检查站与坠机之地的点位在破浪任务上线后有变动',
    sources: [
      ['腾讯新闻 · 长弓溪谷2.0露天刷卡点', 'https://news.qq.com/rain/a/20260913A039VD00'],
      ['游侠 · 长弓露天刷卡点位大全', 'https://m.ali213.net/news/gl2609/1809297.html'],
      ['17173 · 长弓篇', 'https://news.17173.com/content/03062026/170136704.shtml'],
      ['知乎 · 露天房卡刷新点位（长弓篇）', 'https://zhuanlan.zhihu.com/p/1909277390418477465'],
    ],
  },
  { slug: 'bakeshi', name: '巴克什', w: 1077, h: 1600, gsMap: { id: 146, catalog: 6236 } },
  { slug: 'hangtianjidi', name: '航天基地', w: 1394, h: 1600, gsMap: { id: 145, catalog: 6193 } },
  {
    slug: 'chaoxijianyu', name: '潮汐监狱', w: 1525, h: 1600,
    note: '牢房在地下，图上标在官方地图工具标注牢房容器的区域',
    sources: [
      ['17173 · 潮汐监狱六个刷卡点', 'https://news.17173.com/content/04012026/154137875.shtml'],
      ['知乎 · 露天房卡刷新点位（监狱篇）', 'https://zhuanlan.zhihu.com/p/1939699189358499022'],
      ['腾讯新闻 · 监狱六大刷卡点', 'https://news.qq.com/rain/a/20251125A04FCD00'],
    ],
  },
  { slug: 'az3', name: 'AZ3', w: 1600, h: 1174, gsMap: { id: 216, catalog: 8613 } },
]

/* 长弓溪谷的截图全部出自这篇 2.0 版本的图文攻略 */
const CG_SHOT_SRC = ['腾讯新闻 · 长弓溪谷2.0露天刷卡点', 'https://news.qq.com/rain/a/20260913A039VD00']
/* 潮汐监狱的截图全部出自这篇图文攻略 */
const CX_SHOT_SRC = ['腾讯新闻 · 监狱六大刷卡点', 'https://news.qq.com/rain/a/20251125A04FCD00']

/**
 * 点位。字段：
 *   area   区域名（官方地图工具口径，攻略里的别名写进 desc 或 note）
 *   spot   具体位置短名
 *   desc   位置描述
 *   req    前置条件（需要先刷卡进门、需要触发某事件等），没有则不写
 *   approx true 表示只标到所在建筑或区域，具体位置以 desc 为准
 *   gs     游民互动地图上同一点位的编号，用来拼「查看来源」链接
 *   shots  截图张数；文件名里的「第几张」从 1 起
 *   shotSrc 截图出处 [名称, 网址]，逐张一项；带 gs 的点位不写，默认指回游民上该点位的页面
 *   shotNote 截图的补充说明（比如只能在房外用高倍镜看到），没有则不写
 */
export const KEYCARD_SPOTS = {
  linghaodaba: [
    { area: '行政辖区', spot: '二楼暗室', desc: '二楼暗室的桌面上可能刷新房卡。', x: 0.6489, y: 0.29, shots: 1, gs: 858546 },
    { area: '坝顶', spot: '大坝金库', desc: '金库最里面的会议桌上可能刷新房卡，两侧地面会刷金条。', req: '金库大门要用导弹轰开或完成破壁者行动', x: 0.6928, y: 0.044, shots: 1, gs: 858545 },
    { area: '行政辖区', spot: '一楼书房', desc: '一楼最里面那间书房的桌面上可能刷新房卡，据玩家反馈是零号大坝出卡率最高的位置。', x: 0.6567, y: 0.2761, shots: 1, gs: 858544 },
    { area: '小变电站', spot: '变电站宿舍', desc: '变电站宿舍内的桌面上可能刷新房卡。', req: '宿舍门需要房卡开启', x: 0.5709, y: 0.7726, shots: 1, gs: 858539 },
    { area: '游客中心', spot: '二楼房间', desc: '二楼房间的桌面上可能刷新房卡。', x: 0.8967, y: 0.8782, shots: 1, gs: 858538 },
    { area: '主变电站', spot: '变电站技术室', desc: '技术室内的桌面上可能刷新房卡；在室外的窗户缝就能提前看到桌面上有没有卡。', req: '技术室门需要房卡开启', x: 0.65, y: 0.6507, shots: 1, gs: 858537 },
    { area: '水泥厂', spot: '办公室', desc: '办公室进门处的铁架子推车上可能刷新房卡，保险柜前的桌子上也有机会。', req: '办公室门需要房卡开启', x: 0.2794, y: 0.5811, shots: 1, gs: 858536 },
  ],
  changgongxigu: [
    { area: '蓝港码头', spot: '前台', desc: '进门大厅正对大门的前台桌面上可能刷新房卡；前台下方还有可以搜索的电脑机箱。桌面位置较高，容易漏看。', shots: 1, shotSrc: [CG_SHOT_SRC], x: 0.6605, y: 0.8749 },
    { area: '钻石皇后酒店', spot: '一楼大厅喷泉台', desc: '一楼大厅喷泉水池最高的平台上可能刷新房卡，紧挨着可以搜索的鸟窝；这里多出蓝卡。', shots: 1, shotSrc: [CG_SHOT_SRC], x: 0.4283, y: 0.78 },
    { area: '钻石皇后酒店', spot: '一楼左上角房间卫生间', desc: '酒店主楼一楼最左上角的小房间里，卫生间洗手台上可能刷新房卡。', approx: true, shots: 1, shotSrc: [CG_SHOT_SRC], x: 0.3903, y: 0.7183 },
    { area: '检查站', spot: '一层铁皮箱', desc: '铁门内房间中央的铁皮箱上会刷房卡，旁边常有手提箱可以搜索。旧点位在二楼宿舍的木箱上，破浪任务上线后迁到了这里。', shots: 1, shotSrc: [CG_SHOT_SRC], x: 0.3018, y: 0.939 },
    { area: '坠机之地', spot: '飞机一楼卫生间', desc: '触发坠机事件后，从红灯小门进入飞机残骸，左转的卫生间洗手台上会刷房卡，旁边有医疗包。', req: '需要触发坠机事件', approx: true, shots: 1, shotSrc: [CG_SHOT_SRC], x: 0.2466, y: 0.7403 },
    { area: '渔村', spot: '中部绿箱', desc: '没有坠机事件、渔村出现时，渔村中部的一只绿色箱子上会刷房卡。旧点位在坠机之地最左下角的小船船头，现已迁移。', req: '需要没有坠机事件', approx: true, shots: 1, shotSrc: [CG_SHOT_SRC], x: 0.2714, y: 0.8113 },
    { area: '变电站', spot: '里侧小房间', desc: '最里侧放小保险箱的那间房里，机箱旁的桌面上可能刷新房卡；桌面有时会被杂物盖住。', shots: 1, shotSrc: [CG_SHOT_SRC], x: 0.3327, y: 0.4507 },
    { area: '钻石皇后酒店', spot: '二楼国王房', desc: '二楼国王房卧室左侧的床头柜上可能刷新房卡。', req: '需要国王房卡开门', approx: true, shots: 2, shotSrc: [CG_SHOT_SRC], x: 0.4784, y: 0.7183 },
    { area: '钻石皇后酒店', spot: '黑桃房二楼', desc: '黑桃房二楼卧室右侧（靠电脑一侧）的床头柜上可能刷新房卡。', req: '需要黑桃房卡开门', approx: true, shots: 1, shotSrc: [CG_SHOT_SRC], shotNote: '从阳台用高倍镜隔窗看床头柜，房间本身要黑桃房卡才能进', x: 0.4664, y: 0.8064 },
  ],
  bakeshi: [
    { area: '巴别塔', spot: '医疗区', desc: '医疗区的沙发上可能刷新房卡。', x: 0.6126, y: 0.9184, shots: 1, gs: 859453 },
    { area: '皇家博物馆', spot: '一楼', desc: '一楼靠近废弃展厅入口的桌面上概率刷新房卡。', x: 0.3689, y: 0.3825, shots: 3, gs: 859448 },
    { area: '皇家博物馆', spot: '地下东楼前台', desc: '地下东楼前台、放着手提箱的那张桌面上概率刷新房卡。', x: 0.4675, y: 0.3992, shots: 1, gs: 859447 },
    { area: '巴克什大浴场', spot: '一楼吧台', desc: '一楼大洞旁边的吧台上概率刷新房卡，这里的出卡概率比较高。', x: 0.407, y: 0.1454, shots: 1, gs: 859446 },
    { area: '蓝汀旅馆', spot: '一楼前台', desc: '一楼的前台桌面上概率刷新房卡。', x: 0.1571, y: 0.2653, shots: 1, gs: 859445 },
    { area: '蓝汀旅馆', spot: '二楼', desc: '二楼的桌面上概率刷新房卡。', x: 0.1798, y: 0.2336, shots: 1, gs: 859444 },
  ],
  hangtianjidi: [
    { area: '离心机室', spot: '一楼玻璃房', desc: '一楼玻璃房（摆着医疗器械的那间）的桌面上会刷房卡。', x: 0.3935, y: 0.4947, shots: 2, gs: 858941 },
    { area: '宿舍区', spot: '3号宿舍二楼', desc: '3号宿舍二楼第一间房的电脑旁会刷钥匙卡。', x: 0.0299, y: 0.2141, shots: 2, gs: 858940 },
    { area: '总裁室', spot: '西侧保险柜房', desc: '西侧放保险柜的房间里，大理石台面上会刷房卡；靠门口的桌面会刷笔记本和便携雷达。', x: 0.4544, y: 0.4442, shots: 2, gs: 858939 },
    { area: '总裁室', spot: '总裁办公室', desc: '总裁办公室的桌面上会刷房卡。', x: 0.4782, y: 0.4511, shots: 1, gs: 858938 },
    { area: '蓝室', spot: '二楼第一个房间', desc: '从楼梯上二楼后第一个房间的桌面上会刷各种房卡。', x: 0.542, y: 0.346, shots: 3, gs: 858937 },
  ],
  chaoxijianyu: [
    { area: '行政区', spot: '小保险房门口', desc: '小保险房门口外侧的桌子上可能刷新房卡，位置在骇客电脑对面。', shots: 1, shotSrc: [CX_SHOT_SRC], x: 0.2496, y: 0.5124 },
    { area: '囚犯活动区', spot: '图书馆二楼', desc: '综合楼西北侧的图书馆在二楼，靠里、放着手提箱的那张金属桌上概率刷新房卡。', approx: true, shots: 2, shotSrc: [CX_SHOT_SRC], x: 0.2868, y: 0.2879 },
    { area: '中央深层监狱', spot: '电梯井顶层', desc: '电梯井顶层西侧、机房电脑机箱旁的桌面上可能刷新房卡；从西侧复活点拿完装备后就在隔壁。', shots: 2, shotSrc: [CX_SHOT_SRC], x: 0.3818, y: 0.3557 },
    { area: '牢房', spot: '南边一楼中间牢房', desc: '南边一楼中间那间牢房（1 层 02 号房）门背后的床垫下面可能刷新房卡。', approx: true, shots: 1, shotSrc: [CX_SHOT_SRC], x: 0.5274, y: 0.2924 },
    { area: '牢房', spot: '南边一楼东侧牢房', desc: '南边一楼东侧那间牢房的柜子里（第一层）可能刷新房卡。', approx: true, shots: 1, shotSrc: [CX_SHOT_SRC], x: 0.5802, y: 0.3084 },
    { area: '牢房', spot: '南边二楼', desc: '同一位置二楼牢房的柜子里（第二层）可能刷新房卡；可以隔着铁栏杆先看柜里有没有卡。', req: '需要二级监狱权限卡开门', approx: true, shots: 1, shotSrc: [CX_SHOT_SRC], shotNote: '隔着铁栏杆用高倍镜看柜内', x: 0.5865, y: 0.3147 },
  ],
  az3: [
    { area: '压水堆', spot: '一层前台', desc: '一层的前台桌面上会刷房卡。', approx: true, x: 0.771, y: 0.2642, shots: 1, gs: 892827 },
    { area: '核心区', spot: '三楼东侧小房间', desc: '核心区（RBMK 反应堆）三楼东侧小房间内的会议桌上会刷房卡。', approx: true, x: 0.5233, y: 0.3962, shots: 1, gs: 892826 },
    { area: '核心区', spot: '二楼汽轮机室', desc: '核心区（RBMK 反应堆）二楼汽轮机室里、靠近楼梯的桌面上会刷房卡。', approx: true, x: 0.4785, y: 0.4207, shots: 1, gs: 892825 },
    { area: '老科学院', spot: '二楼第一个房间', desc: '二楼第一个房间的圆桌上会刷房卡。', approx: true, x: 0.2879, y: 0.6932, shots: 1, gs: 892824 },
    { area: '仿星器研究所', spot: '二层休息区', desc: '二层右侧走廊尽头的休息区桌面上会刷房卡。', x: 0.7819, y: 0.4163, shots: 1, gs: 892823 },
    { area: '乏燃料处理厂', spot: '二楼', desc: '二楼的桌面上会刷房卡。', x: 0.1749, y: 0.7363, shots: 1, gs: 892822 },
  ],
}

/** 游民互动地图上单个点位的页面：每个点有独立网址，可看到玩家贴的游戏内参考截图 */
export const gamerskyUrl = (slug, gs) => {
  const m = KEYCARD_MAPS.find((it) => it.slug === slug)
  if (!m || !m.gsMap || !gs) return ''
  return `https://www.gamersky.com/tools/map/?mapId=${m.gsMap.id}&landmarkCatalogId=${m.gsMap.catalog}&landmarkId=${gs}`
}

/** 点位截图的文件路径（相对站点根，调用方自行拼 BASE_URL） */
export const shotFile = (slug, n, k) => `keycards/shots/${slug}-${n}-${k}.jpg`

/** 第 k 张截图（k 从 0 起）的出处 [名称, 网址]：攻略配图看 shotSrc，游民点位的截图指回该点位的页面 */
export const shotSource = (slug, sp, k) => {
  if (sp.shotSrc && sp.shotSrc.length) return sp.shotSrc[Math.min(k, sp.shotSrc.length - 1)]
  const url = gamerskyUrl(slug, sp.gs)
  return url ? ['游民星空互动地图 · 玩家投稿', url] : ['', '']
}
