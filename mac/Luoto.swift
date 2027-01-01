import AppKit
import Foundation
import UniformTypeIdentifiers
@preconcurrency import WebKit

// Luoto's only privileged network calls. Both the endpoint and the shape of the
// request are fixed here. A page cannot use this bridge as a general HTTP client.
@MainActor
final class WeatherBridge: NSObject, WKScriptMessageHandlerWithReply {
  private let report: URL
  private let client: URLSession
  private let dateFormat: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.timeZone = TimeZone(secondsFromGMT: 0)
    f.dateFormat = "EEE',' dd MMM yyyy HH':'mm':'ss zzz"
    return f
  }()

  init(report: URL) {
    self.report = report
    let config = URLSessionConfiguration.ephemeral
    config.urlCache = URLCache(memoryCapacity: 18 * 1024 * 1024, diskCapacity: 0)
    config.httpShouldSetCookies = false
    config.httpCookieStorage = nil
    config.urlCredentialStorage = nil
    config.timeoutIntervalForRequest = 8
    config.timeoutIntervalForResource = 10
    config.requestCachePolicy = .useProtocolCachePolicy
    client = .init(configuration: config)
    super.init()
  }

  private func endpoint(_ args: [String: String]) -> URL? {
    guard let key = args["key"], let lat = Double(args["lat"] ?? ""),
      let lon = Double(args["lon"] ?? ""),
      (59.4...70.15).contains(lat), (19.0...31.65).contains(lon)
    else { return nil }
    if key == "alerts" {
      return URL(string: "https://alerts.fmi.fi/cap/feed/atom_en-GB.xml")
    }
    guard key == "met" || key == "nowcast" else { return nil }
    let route = key == "met" ? "locationforecast" : "nowcast"
    var parts = URLComponents(string: "https://api.met.no/weatherapi/\(route)/2.0/complete")
    let country = Locale(identifier: "en_US_POSIX")
    parts?.queryItems = [
      URLQueryItem(name: "lat", value: String(format: "%.4f", locale: country, lat)),
      URLQueryItem(name: "lon", value: String(format: "%.4f", locale: country, lon)),
    ]
    return parts?.url
  }

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void
  ) {
    guard message.frameInfo.isMainFrame,
      let source = message.frameInfo.request.url, source.isFileURL,
      source.standardizedFileURL.path == report.standardizedFileURL.path,
      let args = message.body as? [String: String], let url = endpoint(args)
    else {
      replyHandler(nil, "Unsupported weather request")
      return
    }
    var request = URLRequest(url: url)
    request.setValue(
      "LuotoWeather/1.0 (+https://github.com/milimithrandir/luoto-weather)",
      forHTTPHeaderField: "User-Agent")
    Task {
      do {
        let (data, response) = try await client.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
          http.url?.host == url.host, data.count < 25_000_000,
          let body = String(data: data, encoding: .utf8)
        else {
          replyHandler(nil, "Unavailable feed")
          return
        }
        var answer: [String: Any] = ["body": body]
        if let header = http.value(forHTTPHeaderField: "Expires"),
          let date = dateFormat.date(from: header)
        {
          answer["expires"] = date.timeIntervalSince1970 * 1000
        }
        replyHandler(answer, nil)
      } catch {
        replyHandler(nil, "Feed request failed")
      }
    }
  }
}

@main
@MainActor
final class Luoto: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKDownloadDelegate,
  WKScriptMessageHandler
{
  private var window: NSWindow!
  private var web: WKWebView!
  private let testing = CommandLine.arguments.contains("--smoke")
  private let cold = CommandLine.arguments.contains("--cold")
  private var deadline = Date.distantFuture
  private var state = "Waiting for WebKit"
  private var zoom: CGFloat = 1
  private var csvExports: [ObjectIdentifier: CSVExport] = [:]
  private let report = Bundle.main.url(forResource: "index", withExtension: "html")!

  static func main() {
    let app = NSApplication.shared
    let delegate = Luoto()
    app.delegate = delegate
    app.setActivationPolicy(delegate.testing ? .accessory : .regular)
    withExtendedLifetime(delegate) { app.run() }
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    let config = WKWebViewConfiguration()
    let scripts = config.userContentController
    scripts.addScriptMessageHandler(
      WeatherBridge(report: report), contentWorld: .page, name: "weather")
    scripts.add(self, name: "printReport")
    if testing {
      config.websiteDataStore = .nonPersistent()
      var script = """
        window.errors = []
        window.addEventListener('error', e => window.errors.push(e.message))
        window.addEventListener('unhandledrejection', e => window.errors.push(String(e.reason)))
        """
      if cold {
        script += "\nObject.defineProperty(window, '__snapshot', {get:()=>undefined, set:()=>{}})"
      }
      scripts.addUserScript(
        WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
    config.applicationNameForUserAgent = "LuotoWeather/1.0"
    web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1240, height: 895), configuration: config)
    web.navigationDelegate = self
    web.allowsBackForwardNavigationGestures = true
    web.allowsMagnification = true
    window = NSWindow(
      contentRect: web.frame,
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    window.styleMask.remove(.fullSizeContentView)
    window.contentView = web
    window.minSize = NSSize(width: 350, height: 425)
    window.title = "Luoto"
    window.center()
    if !testing {
      window.setFrameAutosaveName("LuotoWeather")
      createMenus()
      window.makeKeyAndOrderFront(nil)
      NSApplication.shared.activate(ignoringOtherApps: true)
    }
    web.loadFileURL(report, allowingReadAccessTo: report)
    if testing {
      deadline = Date().addingTimeInterval(32)
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.smokeTest() }
    }
  }

  private func createMenus() {
    let bar = NSMenu()
    func menu(_ name: String) -> NSMenu {
      let item = NSMenuItem()
      let m = NSMenu(title: name)
      item.submenu = m
      bar.addItem(item)
      return m
    }
    let app = menu("Luoto")
    app.addItem(
      withTitle: "About Luoto", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
      keyEquivalent: "")
    app.addItem(.separator())
    app.addItem(
      withTitle: "Hide Luoto", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    app.addItem(
      withTitle: "Quit Luoto", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    let file = menu("File")
    file.addItem(withTitle: "Search Locations…", action: #selector(find), keyEquivalent: "k")
      .target = self
    file.addItem(withTitle: "Print Forecast…", action: #selector(printReport), keyEquivalent: "p")
      .target =
      self
    file.addItem(.separator())
    file.addItem(
      withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    let edit = menu("Edit")
    for (name, action, key) in [
      ("Undo", "undo:", "z"), ("Cut", "cut:", "x"), ("Copy", "copy:", "c"),
      ("Paste", "paste:", "v"), ("Select All", "selectAll:", "a"),
    ] {
      edit.addItem(withTitle: name, action: Selector(action), keyEquivalent: key)
    }
    let view = menu("View")
    for (i, key) in ["Forecast", "Radar", "Compare", "Accuracy"].enumerated() {
      let item = view.addItem(
        withTitle: key, action: #selector(go(_:)), keyEquivalent: String(i + 1))
      item.target = self
      item.tag = i
    }
    view.addItem(.separator())
    view.addItem(withTitle: "Reload", action: #selector(reload), keyEquivalent: "r").target = self
    view.addItem(withTitle: "Actual Size", action: #selector(changeZoom(_:)), keyEquivalent: "0")
      .target = self
    view.addItem(withTitle: "Zoom In", action: #selector(changeZoom(_:)), keyEquivalent: "=")
      .target = self
    view.addItem(withTitle: "Zoom Out", action: #selector(changeZoom(_:)), keyEquivalent: "-")
      .target = self
    let windows = menu("Window")
    windows.addItem(
      withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windows.addItem(
      withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
    NSApplication.shared.windowsMenu = windows
    NSApplication.shared.mainMenu = bar
  }
  @objc private func go(_ sender: NSMenuItem) {
    let tab = ["forecast", "radar", "compare", "accuracy"][sender.tag]
    web.evaluateJavaScript("location.hash='\(tab)'")
  }
  @objc private func reload() { web.reload() }
  @objc private func changeZoom(_ sender: NSMenuItem) {
    zoom =
      sender.keyEquivalent == "0"
      ? 1 : min(2, max(0.65, zoom + (sender.keyEquivalent == "-" ? -0.1 : 0.1)))
    web.pageZoom = zoom
  }
  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    guard !testing, message.name == "printReport", message.frameInfo.isMainFrame,
      let source = message.frameInfo.request.url, source.isFileURL,
      source.standardizedFileURL.path == report.standardizedFileURL.path,
      window.attachedSheet == nil
    else { return }
    printReport()
  }
  @objc private func printReport() {
    let info = NSPrintInfo.shared.copy() as! NSPrintInfo
    info.horizontalPagination = .fit
    info.isVerticallyCentered = false
    web.printOperation(with: info).runModal(
      for: window, delegate: nil, didRun: nil, contextInfo: nil)
  }
  @objc private func find() {
    web.evaluateJavaScript("document.querySelector('.search-trigger')?.click()")
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = action.request.url else {
      decisionHandler(.cancel)
      return
    }
    if url.isFileURL && url.standardizedFileURL.path == report.standardizedFileURL.path {
      decisionHandler(.allow)
    } else if action.shouldPerformDownload && url.scheme == "blob" {
      decisionHandler(.download)
    } else {
      decisionHandler(.cancel)
      if action.navigationType == .linkActivated && url.scheme == "https" && !testing {
        NSWorkspace.shared.open(url)
      }
    }
  }
  func webView(
    _ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload
  ) {
    download.delegate = self
  }
  func download(
    _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
    completionHandler: @escaping (URL?) -> Void
  ) {
    let panel = NSSavePanel()
    panel.allowedContentTypes = [.commaSeparatedText]
    panel.nameFieldStringValue =
      suggestedFilename.hasSuffix(".csv") ? suggestedFilename : "luoto.csv"
    panel.beginSheetModal(for: window) { answer in
      guard answer == .OK, let url = panel.url else {
        completionHandler(nil)
        return
      }
      do {
        let export = try CSVExport(destination: url)
        self.csvExports[ObjectIdentifier(download)] = export
        completionHandler(export.downloadURL)
      } catch {
        completionHandler(nil)
        NSAlert(error: error).beginSheetModal(for: self.window)
      }
    }
  }
  func downloadDidFinish(_ download: WKDownload) {
    guard let export = csvExports.removeValue(forKey: ObjectIdentifier(download)) else { return }
    do {
      try export.finish()
    } catch {
      NSAlert(error: error).beginSheetModal(for: window)
    }
  }
  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    // A cancelled save panel never began an export.
    guard let export = csvExports.removeValue(forKey: ObjectIdentifier(download)) else { return }
    export.discard()
    NSAlert(error: error).beginSheetModal(for: window)
  }
  private func smokeTest() {
    if Date() > deadline {
      print(state)
      exit(1)
    }
    let code = """
      JSON.stringify({ ...document.querySelector('main')?.dataset, path:location.hash,
         title:document.title, days:document.querySelectorAll('.day-list button').length,
         radar:Boolean(document.querySelector('.map-header .stamp'))&&!document.querySelector('.map-notice'),
         issues:window.errors, ready:document.readyState, stored: (()=>{try {localStorage.setItem('test','1');return localStorage.getItem('test')==='1'}catch{return false}})(),
         body:document.body?.innerText.slice(0,160)})
      """
    web.evaluateJavaScript(code) { result, error in
      if let text = result as? String {
        self.state = text
        if let fields = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
          fields["weather"] as? String == "ready", fields["days"] as? Int == 5,
          fields["radar"] as? Bool == true, (fields["issues"] as? [String])?.isEmpty == true
        {
          print(text)
          exit(0)
        }
      } else if let error = error {
        self.state = error.localizedDescription
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.smokeTest() }
    }
  }
}
