// BarkPushTests.swift — BarkPush.parseURL 与 server/push/bark.mjs parseBarkUrl
// 同输入同输出对拍（parseURL 是 Bark 注册唯一入口，两端同构漂移只能靠这里拦；
// 期望值全部由 node 实跑 bark.mjs 产出，同 SellEtaTests marketClock 对拍配方）
import Foundation
import Testing
@testable import DeltaForceCore

@Suite("BarkPush.parseURL 对拍")
struct BarkPushTests {
    /// 12 位合法样例 key（同 node 实跑批次）
    private let k = "aBcDeFgHiJkLm"

    @Test("裸 key：合法收默认服务器，10/80 位边界收、9/81 位拒")
    func bareKey() {
        // node: parseBarkUrl("aBcDeFgHiJkLm") → {server:"https://api.day.app", key}
        let parsed = BarkPush.parseURL(k)
        #expect(parsed?.server == BarkPush.defaultServer)
        #expect(parsed?.key == k)
        #expect(BarkPush.parseURL(String(repeating: "a", count: 10)) != nil)  // 下界 10
        #expect(BarkPush.parseURL(String(repeating: "b", count: 80)) != nil)  // 上界 80
        #expect(BarkPush.parseURL(String(repeating: "c", count: 9)) == nil)   // node → null
        #expect(BarkPush.parseURL(String(repeating: "d", count: 81)) == nil)  // node → null
    }

    @Test("https 样例 URL：带/不带路径尾段取首段 key，非默认端口保留（node u.origin 口径）")
    func httpsSampleURL() {
        // node: → {server:"https://api.day.app", key}（u.origin 不含默认端口）
        let withTail = BarkPush.parseURL("https://api.day.app/\(k)/这里改成你的推送内容")
        #expect(withTail?.server == BarkPush.defaultServer)
        #expect(withTail?.key == k)
        let noTail = BarkPush.parseURL("https://api.day.app/\(k)")
        #expect(noTail?.server == BarkPush.defaultServer)
        #expect(noTail?.key == k)
        // node: → {server:"https://api.x.com:8443", key}
        let withPort = BarkPush.parseURL("https://api.x.com:8443/\(k)/push")
        #expect(withPort?.server == "https://api.x.com:8443")
        #expect(withPort?.key == k)
    }

    @Test("bark scheme：裸 host 落 defaultServer、非默认端口保留、空 host 落 defaultServer")
    func barkScheme() {
        // node: bark://api.day.app/<key>/push → {server:"https://api.day.app", key}
        let bareHost = BarkPush.parseURL("bark://api.day.app/\(k)/push")
        #expect(bareHost?.server == BarkPush.defaultServer)
        #expect(bareHost?.key == k)
        // node: bark://api.x.com:8443/<key>/push → {server:"https://api.x.com:8443", key}
        //（回归：URLComponents.host 不含端口，漏拼 portPart 会注册成 443 静默失败）
        let withPort = BarkPush.parseURL("bark://api.x.com:8443/\(k)/push")
        #expect(withPort?.server == "https://api.x.com:8443")
        #expect(withPort?.key == k)
        // node: bark:///<key> → {server:"https://api.day.app", key}
        let emptyHost = BarkPush.parseURL("bark:///\(k)")
        #expect(emptyHost?.server == BarkPush.defaultServer)
        #expect(emptyHost?.key == k)
    }

    @Test("非法输入全拒：空串 / 纯空白 / 非 https·bark scheme / key 不合法")
    func invalidInputs() {
        #expect(BarkPush.parseURL("") == nil)                        // node → null
        #expect(BarkPush.parseURL("   ") == nil)                     // 纯空白 trim 后空
        #expect(BarkPush.parseURL("http://api.day.app/\(k)") == nil) // http 不在契约内
        #expect(BarkPush.parseURL("https://api.day.app/short") == nil) // key 9 位不合法
    }
}
