// SellEtaTests.swift — sellEta.js 口径对账（日内节律 / 到达历时 / 时钟标签 / 可读化）
import Foundation
import Testing
@testable import DeltaForceCore

@Suite("预计卖出时间 SellEta")
struct SellEtaTests {
    @Test("日内节律：连续 3 小时最高窗口允许跨午夜")
    func hourlyProfileWrapsMidnight() {
        let curve = Fixtures.curve(hours: 168) { i in
            let h = i % 24
            return (h == 23 || h == 0 || h == 1) ? 200 : 100
        }
        let p = SellEtaEngine.hourlyProfile(curve)
        #expect(p?.startHour == 23)
        #expect(p?.endHour == 2)
        #expect(p?.liftPct == 1.0)
        #expect(SellEtaEngine.fmtPeak(start: 23, end: 2) == "23–次日 2 点")
        #expect(SellEtaEngine.fmtPeak(start: 19, end: 22) == "19–22 点")
        #expect(SellEtaEngine.fmtPeak(start: 21, end: 0) == "21–24 点")
        #expect(SellEtaEngine.fmtPeak(start: nil, end: 2) == nil)
        #expect(SellEtaEngine.hourlyProfile(Array(curve.prefix(23))) == nil)
    }

    @Test("历史完整上涨段：从 ≤from 首次到达 ≥to，窗口边缘截断不计")
    func reachEpisodes() {
        let prices: [Double] = [10, 12, 15, 9, 11, 16, 8]
        let curve = prices.enumerated().map { CurvePoint(key: String(format: "20261007%02d00", $0.offset), price: $0.element) }
        #expect(SellEtaEngine.reachEpisodes(curve, from: 10, to: 15) == [2, 2])
        #expect(SellEtaEngine.reachEpisodes(curve, from: 5, to: 15) == [])
        #expect(SellEtaEngine.reachEpisodes([], from: 1, to: 2) == [])
    }

    @Test("时钟标签：今日 / 明日 / M-D，分钟四舍五入到整点")
    func friendlyClock() {
        let cal = SellEtaEngine.beijing
        let base = cal.date(from: DateComponents(year: 2026, month: 10, day: 13, hour: 14))!
        #expect(SellEtaEngine.friendlyClock(hit: base.addingTimeInterval(7 * 3600), base: base) == "今日 21:00")
        #expect(SellEtaEngine.friendlyClock(hit: base.addingTimeInterval(7.4 * 3600), base: base) == "今日 21:00")
        #expect(SellEtaEngine.friendlyClock(hit: base.addingTimeInterval(7.5 * 3600), base: base) == "今日 22:00")
        #expect(SellEtaEngine.friendlyClock(hit: base.addingTimeInterval(18 * 3600), base: base) == "明日 08:00")
        #expect(SellEtaEngine.friendlyClock(hit: base.addingTimeInterval(50 * 3600), base: base) == "10-15 16:00")
    }

    @Test("predict：历时中位 / 最快 / 样本数 / ETA 锚点取 max(曲线末点, now)")
    func predictSynthetic() {
        let curve = Fixtures.curve(hours: 48) { i in (i % 24) < 12 ? 100 : 130 }
        let item = Fixtures.item(current: 100, targetSell: 125, curve: curve)
        let now = SellEtaEngine.beijing.date(from: DateComponents(year: 2026, month: 10, day: 13, hour: 14))!
        let eta = SellEtaEngine.predict(item: item, now: now)
        #expect(eta != nil)
        #expect(eta?.atTarget == false)
        #expect(eta?.medianH == 12)
        #expect(eta?.fastestH == 12)
        #expect(eta?.episodes == 2)
        #expect(eta?.trend == .flat)
        #expect(eta?.etaLabel == "明日 02:00")
        #expect(eta?.peakStart == 12)
        #expect(eta?.peakEnd == 15)

        // now 早于曲线末点：锚点用曲线末点（2026-10-08 23:00 + 12h → 10-09 11:00）
        let early = SellEtaEngine.beijing.date(from: DateComponents(year: 2026, month: 10, day: 1, hour: 0))!
        #expect(SellEtaEngine.predict(item: item, now: early)?.etaLabel == "明日 11:00")

        // 现价已达目标：只给日内节律，不给历时
        let at = SellEtaEngine.predict(item: Fixtures.item(current: 130, targetSell: 125, curve: curve), now: now)
        #expect(at?.atTarget == true)
        #expect(at?.medianH == nil)
        #expect(at?.episodes == 0)
        #expect(at?.etaLabel == nil)

        // 缺现价：退化为只给日内节律
        let noInput = SellEtaEngine.predict(item: Fixtures.item(current: nil, targetSell: 125, curve: curve), now: now)
        #expect(noInput?.medianH == nil)
        #expect(noInput?.peakStart == 12)

        // 曲线不足 24 点
        #expect(SellEtaEngine.predict(item: Fixtures.item(current: 1, targetSell: 2, curve: Array(curve.prefix(20))), now: now) == nil)
    }

    @Test("predict：真实样本的 episodes 与 reachEpisodes 一致、标签格式合法")
    func predictFixture() throws {
        let snap = try Fixtures.market()
        var checked = 0
        for it in snap.items where it.curve.count >= 24 {
            guard let eta = SellEtaEngine.predict(item: it) else { continue }
            if let cur = it.current, let target = it.targetSell, cur < target {
                let eps = SellEtaEngine.reachEpisodes(it.curve, from: cur, to: target)
                #expect(eta.episodes == eps.count, Comment(rawValue: it.name))
                #expect(eta.fastestH == eps.first, Comment(rawValue: it.name))
            }
            if let label = eta.etaLabel {
                let ok = label.hasPrefix("今日 ") || label.hasPrefix("明日 ") || label.range(of: #"^\d{1,2}-\d{2} \d{2}:00$"#, options: .regularExpression) != nil
                #expect(ok, Comment(rawValue: label))
            }
            checked += 1
        }
        #expect(checked > 50)
    }

    @Test("历时可读化")
    func fmtHours() {
        #expect(SellEtaEngine.fmtHours(5) == "5 小时")
        #expect(SellEtaEngine.fmtHours(2.5) == "2.5 小时")
        #expect(SellEtaEngine.fmtHours(2.3) == "2.5 小时")
        #expect(SellEtaEngine.fmtHours(72) == "3 天")
        #expect(SellEtaEngine.fmtHours(60) == "2.5 天")
        #expect(SellEtaEngine.fmtHours(0) == "—")
        #expect(SellEtaEngine.fmtHours(nil) == "—")
    }

    // MARK: - 全市场日内节律 marketClock（与 shared/js/sellEta.js 同输入同输出对拍）
    // 下列期望值全部由 node 对 shared/js/sellEta.js 的 marketClock 实跑产出
    //（见各断言旁注释），Swift 端按相同浮点运算顺序实现，逐位相等。

    @Test("marketClock：逐弹归一——同形不同价（×40）等权、判读 / 窗口 / 数据时刻")
    func marketClockNormalize() {
        // 两弹同为「0-11 点 100 / 12-23 点 130」形状，第二弹价格 ×40；
        // 归一后贡献完全相同的比值 → 聚合不被高价弹垄断
        let shape = Fixtures.curve(hours: 48) { i in (i % 24) < 12 ? 100 : 130 }
        let scaled = Fixtures.curve(hours: 48) { i in (i % 24) < 12 ? 4000 : 5200 }
        let clock = SellEtaEngine.marketClock([
            Fixtures.item(name: "低价弹", current: nil, targetSell: nil, curve: shape),
            Fixtures.item(name: "高价弹", current: nil, targetSell: nil, curve: scaled),
        ])
        #expect(clock?.counted == 2)
        // 末点 2026-10-08 23:00 → 数据时刻 23 点，处高位 tertile → 出货
        #expect(clock?.dataHour == 23)
        #expect(clock?.verdict == .sell)
        // 高位窗口 12–15（node 同输入实跑：peak 12-15 / lift 0.29999999999999993）
        #expect(clock?.peakStart == 12)
        #expect(clock?.peakEnd == 15)
        #expect(clock?.liftPct == 0.29999999999999993)
        #expect(clock?.levels[0] == 0.8695652173913043)   // = 100 / 115
        #expect(clock?.levels[12] == 1.1304347826086956)  // = 130 / 115
        #expect(clock?.levels[23] == 1.1304347826086956)
        // 判读文案（对齐倒卖手册 WINDOWS 用语）
        #expect(MarketClock.Verdict.buy.label == "扫货")
        #expect(MarketClock.Verdict.wait.label == "观望")
        #expect(MarketClock.Verdict.sell.label == "出货")
    }

    @Test("marketClock：数据时刻取最新末点 key 前缀——跨弹取更晚、双格式通用、不看设备时区")
    func marketClockDataHourTimezone() {
        // 弹 A 末点 2026-10-08 23:00、弹 B 末点 2026-10-14 01:00 → 取 01:00。
        // 若用 Date + 访问者时区（网页端 keyToDate 旧口径）解析，海外设备会把
        // 「次日 01:00」算成当地前一天的时刻；marketClock 只做 key 数值前缀比较
        // （API 不收 calendar），任何设备时区下结果一致——海外不错位
        let a = Fixtures.curve(hours: 48) { _ in 100 }
        let b = Fixtures.curve(hours: 26, start: (y: 2026, m: 10, d: 13)) { _ in 500 }
        #expect(a[a.count - 1].key == "202610082300")
        #expect(b[b.count - 1].key == "202610140100")
        let clock = SellEtaEngine.marketClock([
            Fixtures.item(name: "A", current: nil, targetSell: nil, curve: a),
            Fixtures.item(name: "B", current: nil, targetSell: nil, curve: b),
        ])
        #expect(clock?.counted == 2)
        #expect(clock?.dataHour == 1)

        // kkrb 10 位小时档 key 同样可用：末点 2026101401 → 数据时刻 1 点
        let c10 = (0..<24).map { CurvePoint(key: String(format: "20261013%02d", $0), price: 100) }
            + [CurvePoint(key: "2026101401", price: 100)]
        let clock10 = SellEtaEngine.marketClock([
            Fixtures.item(name: "A", current: nil, targetSell: nil, curve: a),
            Fixtures.item(name: "C", current: nil, targetSell: nil, curve: c10),
        ])
        #expect(clock10?.dataHour == 1)
    }

    @Test("marketClock：全天平坦 → 判读观望、lift 为 0、首窗口 0–3")
    func marketClockFlat() {
        let clock = SellEtaEngine.marketClock([
            Fixtures.item(name: "平价弹", current: nil, targetSell: nil, curve: Fixtures.curve(hours: 48) { _ in 777 }),
        ])
        #expect(clock?.counted == 1)
        #expect(clock?.dataHour == 23)
        #expect(clock?.verdict == .wait)
        #expect(clock?.liftPct == 0)
        #expect(clock?.peakStart == 0)
        #expect(clock?.peakEnd == 3)
        #expect(clock?.levels[0] == 1)
    }

    @Test("marketClock：末点处低位 tertile → 判扫货")
    func marketClockBuy() {
        // 26 点曲线（2026-10-13 00:00 起）：0-5 点 90、其余 120，末点 10-14 01:00
        let curve = Fixtures.curve(hours: 26, start: (y: 2026, m: 10, d: 13)) { i in (i % 24) <= 5 ? 90 : 120 }
        let clock = SellEtaEngine.marketClock([
            Fixtures.item(name: "晨低弹", current: nil, targetSell: nil, curve: curve),
        ])
        #expect(clock?.counted == 1)
        #expect(clock?.dataHour == 1)
        #expect(clock?.verdict == .buy)
        // node 同输入实跑：peak 6-9 / lift 0.33333333333333326 / levels[0]=0.8125 / levels[6]=1.0833333333333333
        #expect(clock?.peakStart == 6)
        #expect(clock?.peakEnd == 9)
        #expect(clock?.liftPct == 0.33333333333333326)
        #expect(clock?.levels[0] == 0.8125)
        #expect(clock?.levels[6] == 1.0833333333333333)
    }

    @Test("marketClock：曲线不足 24 点跳过；全不足 / 空数组返回 nil")
    func marketClockEdges() {
        let short = Fixtures.curve(hours: 20) { _ in 100 }
        #expect(SellEtaEngine.marketClock([Fixtures.item(name: "短曲线", current: nil, targetSell: nil, curve: short)]) == nil)
        #expect(SellEtaEngine.marketClock([]) == nil)
        // 有效 + 无效混合：只聚有效的
        let good = Fixtures.curve(hours: 48) { i in (i % 24) < 12 ? 100 : 130 }
        let mixed = SellEtaEngine.marketClock([
            Fixtures.item(name: "好弹", current: nil, targetSell: nil, curve: good),
            Fixtures.item(name: "短曲线", current: nil, targetSell: nil, curve: short),
        ])
        #expect(mixed?.counted == 1)
    }

    @Test("marketClock：真实样本与网页端同输入同输出（node 预期值逐位对拍）")
    func marketClockFixtureParity() throws {
        let snap = try Fixtures.market()
        let clock = SellEtaEngine.marketClock(snap.items)
        // node -e "marketClock(require('shared/fixtures/market-sample.json').items)" 实跑：
        // counted 67 / dataHour 13 / peak 14-17 / liftPct 0.06341210086936577 / verdict "sell"
        // （fixture 为会随数据刷新变化的真实样本——刷新后需用同命令重跑并同步下方常量）
        #expect(clock?.counted == 67)
        #expect(clock?.dataHour == 13)
        #expect(clock?.peakStart == 14)
        #expect(clock?.peakEnd == 17)
        #expect(clock?.liftPct == 0.06341210086936577)
        #expect(clock?.verdict == .sell)
        // 24 小时相对水位逐位相等（node JSON.stringify 全精度输出，Double 字面量同值往返）
        let expected: [Double?] = [
            0.9828899437023954, 0.9812371383609733, 0.9735561667019251, 0.9782245653099316,
            0.9860932614658662, 0.9968892236157045, 0.9740336523865071, 0.9594507788662278,
            0.9681268805140497, 0.9740336523865071, 0.9861635220125785, 0.9867920240868033,
            0.9985103974259668, 1.007267441860465, 1.019407940887621, 1.0220588235294117,
            1.019407940887621, 1.0089879185652775, 1.007267441860465, 1.0167856636247579,
            1.0225813781741748, 1.019407940887621, 1.0115150740120677, 1.0021425510641337,
        ]
        #expect(clock?.levels.count == 24)
        #expect(clock?.levels == expected)
    }

    // MARK: - 日抛 dayTradeEta / isDayTrade（与 shared/js/sellEta.js 同输入同输出对拍）
    // 期望值全部由 node 对 shared/js/sellEta.js 的 dayTradeEta / isDayTradeItem
    // 实跑产出（同 marketClock 系列配方），Swift 端按同形曲线与同浮点运算序对拍。

    /// 日抛条目夹具（Fixtures.item 不带 taxRate 位，税率异常分支需自定税率）
    private func dayTradeItem(current: Double?, taxRate: Double = 0.15, curve: [CurvePoint]) -> MarketItem {
        MarketItem(name: "测试弹", current: current, taxRate: taxRate, curve: curve, signal: .wait)
    }

    @Test("日抛三常量：与 sellEta.js DAY_TRADE_* 逐值对齐（sellEta.js:268-272，改任一侧必须同步）")
    func dayTradeConstants() {
        #expect(SellEtaEngine.DayTrade.minNetPct == 0.05)
        #expect(SellEtaEngine.DayTrade.maxH == 24)
        #expect(SellEtaEngine.DayTrade.minEpisodes == 2)
    }

    @Test("dayTradeEta：正向路径与 sellEta.js 同输入对拍（node 实跑 medianH 12 / episodes 2 / sellFor 123.52941176470588）")
    func dayTradeEtaHappyPath() {
        // 「0-11 点 100 / 12-23 点 130」48 点曲线、现价 100、税率 0.15：
        // sellFor = 100×1.05÷0.85，两段完整上涨各 12h
        let curve = Fixtures.curve(hours: 48) { i in (i % 24) < 12 ? 100 : 130 }
        let item = dayTradeItem(current: 100, curve: curve)
        let eta = SellEtaEngine.dayTradeEta(item: item)
        #expect(eta?.medianH == 12)
        #expect(eta?.fastestH == 12)
        #expect(eta?.episodes == 2)
        #expect(eta?.sellFor == 123.52941176470588)
        // 中位 12h ≤ maxH → 日抛成立（node isDayTradeItem 同输入 true）
        #expect(SellEtaEngine.isDayTrade(item: item))
    }

    @Test("dayTradeEta：守卫分支全拒（曲线<24 点 / 现价缺失或非正 / 税率异常 / 上涨段不足）")
    func dayTradeEtaGuards() {
        let curve = Fixtures.curve(hours: 48) { i in (i % 24) < 12 ? 100 : 130 }
        #expect(SellEtaEngine.dayTradeEta(item: dayTradeItem(current: 100, curve: Array(curve.prefix(23)))) == nil)
        #expect(SellEtaEngine.dayTradeEta(item: dayTradeItem(current: nil, curve: curve)) == nil)
        #expect(SellEtaEngine.dayTradeEta(item: dayTradeItem(current: 0, curve: curve)) == nil)
        #expect(SellEtaEngine.dayTradeEta(item: dayTradeItem(current: -5, curve: curve)) == nil)
        #expect(SellEtaEngine.dayTradeEta(item: dayTradeItem(current: 100, taxRate: 0, curve: curve)) == nil)
        #expect(SellEtaEngine.dayTradeEta(item: dayTradeItem(current: 100, taxRate: 1, curve: curve)) == nil)
        // 单段完整上涨 < minEpisodes（node 同输入实跑 eps=[24] → null）
        let oneEps = Fixtures.curve(hours: 48) { i in i < 24 ? 100 : 130 }
        #expect(SellEtaEngine.dayTradeEta(item: dayTradeItem(current: 100, curve: oneEps)) == nil)
    }

    @Test("isDayTrade：中位 == maxH 判日抛（边界含等号）、略超判否、eta 缺失且算不出判否")
    func dayTradeJudgement() {
        let curve = Fixtures.curve(hours: 48) { i in (i % 24) < 12 ? 100 : 130 }
        let item = dayTradeItem(current: 100, curve: curve)
        // node: isDayTradeItem(item, {medianH:24}) → true / {medianH:24.5} → false
        let atLimit = SellEtaEngine.DayTradeEta(medianH: 24, fastestH: 24, episodes: 2, sellFor: 1)
        let overLimit = SellEtaEngine.DayTradeEta(medianH: 24.5, fastestH: 24, episodes: 2, sellFor: 1)
        #expect(SellEtaEngine.isDayTrade(item: item, eta: atLimit))
        #expect(!SellEtaEngine.isDayTrade(item: item, eta: overLimit))
        // eta 缺省且条目算不出（曲线不足 24 点）→ false（node 同输入 false）
        #expect(!SellEtaEngine.isDayTrade(item: dayTradeItem(current: 100, curve: Array(curve.prefix(23)))))
    }
}
