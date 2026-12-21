import CarPlay
import Foundation

struct CarPlace: Decodable {
  let name: String
  let address: String
  let lat: Double
  let lon: Double
}

struct CarDest: Decodable {
  let name: String
  let arrivalPct: Double
  let status: String
}

/// What the app sends. Only the fields the CarPlay screen shows are read.
struct CarStateData: Decodable {
  var battery: Double
  var rangeKm: Double
  var consumption: Double
  var battTemp: String?
  var driving: Bool
  var reserve: Double
  var obd: Bool
  var charging: Bool?
  var recents: [CarPlace]?
  var dest: CarDest?
}

/**
 Holds the latest state and draws the CarPlay screen from it: one information
 screen (range, battery, consumption, battery temperature, arrival) with up to
 three buttons. Everything that touches CarPlay runs on the main thread.
 */
final class CarStore {
  static let shared = CarStore()

  var onAction: (() -> Void)?

  private let lock = NSLock()
  private var pendingReserve = -1
  private var pendingDestination = ""
  private var pendingEnd = false

  private var state: CarStateData?
  private weak var interface: CPInterfaceController?
  private var info: CPInformationTemplate?

  // MARK: from the app

  func setState(_ json: String) {
    guard let data = json.data(using: .utf8),
          let decoded = try? JSONDecoder().decode(CarStateData.self, from: data) else { return }
    DispatchQueue.main.async {
      self.state = decoded
      self.refresh()
    }
  }

  func takeReserve() -> Int {
    lock.lock()
    defer { lock.unlock() }
    let v = pendingReserve
    pendingReserve = -1
    return v
  }

  func takeDestination() -> String {
    lock.lock()
    defer { lock.unlock() }
    let v = pendingDestination
    pendingDestination = ""
    return v
  }

  func takeEndDrive() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    let v = pendingEnd
    pendingEnd = false
    return v
  }

  // MARK: CarPlay connection

  func connect(_ controller: CPInterfaceController) {
    interface = controller
    let template = CPInformationTemplate(title: "Range Pilot", layout: .twoColumn, items: items(), actions: actions())
    info = template
    controller.setRootTemplate(template, animated: false, completion: nil)
    // ask the app for fresh numbers
    onAction?()
  }

  func disconnect() {
    interface = nil
    info = nil
  }

  // MARK: the screen

  private func refresh() {
    guard let template = info else { return }
    template.items = items()
    template.actions = actions()
  }

  private func items() -> [CPInformationItem] {
    guard let s = state else {
      return [CPInformationItem(title: "Range", detail: "Open Range Pilot on the phone")]
    }
    var rows: [CPInformationItem] = []
    let range = Int(max(0, s.rangeKm).rounded())
    let reserve = Int(s.reserve.rounded())
    rows.append(CPInformationItem(title: "Range", detail: reserve > 0 ? "\(range) km to \(reserve)%" : "\(range) km"))
    var battery = "\(Int(min(100, max(0, s.battery)).rounded()))%"
    if s.charging == true {
      battery += " · charging"
    } else if !s.obd {
      battery += " · estimated"
    }
    rows.append(CPInformationItem(title: "Battery", detail: battery))
    rows.append(CPInformationItem(title: "Consumption", detail: String(format: "%.1f kWh/100 km", s.consumption)))
    if let temp = s.battTemp, !temp.isEmpty {
      rows.append(CPInformationItem(title: "Battery temp", detail: temp))
    }
    if let d = s.dest {
      let verdict = d.status == "ok" ? "You can make it" : d.status == "tight" ? "You can make it, just" : "Charge needed"
      rows.append(CPInformationItem(title: "On arrival", detail: "\(Int(d.arrivalPct.rounded()))% · \(verdict)"))
    }
    return rows
  }

  private func actions() -> [CPTextButton] {
    guard let s = state else { return [] }
    let reserve = Int(s.reserve.rounded())
    var buttons: [CPTextButton] = []
    buttons.append(CPTextButton(title: "Reserve \(reserve)%", textStyle: .normal) { [weak self] _ in
      self?.cycleReserve()
    })
    if s.driving {
      buttons.append(CPTextButton(title: "Can I make it?", textStyle: .normal) { [weak self] _ in
        self?.showDestinations()
      })
      buttons.append(CPTextButton(title: "End drive", textStyle: .confirm) { [weak self] _ in
        self?.confirmEnd()
      })
    }
    return buttons
  }

  private func cycleReserve() {
    guard var s = state else { return }
    let now = Int(s.reserve.rounded())
    let next = now <= 0 ? 10 : (now < 20 ? 20 : 0)
    lock.lock()
    pendingReserve = next
    lock.unlock()
    // the button shows the choice at once; the range follows when the app answers
    s.reserve = Double(next)
    state = s
    refresh()
    onAction?()
  }

  private func confirmEnd() {
    guard let controller = interface else { return }
    let end = CPAlertAction(title: "End drive", style: .destructive) { [weak self] _ in
      guard let self = self else { return }
      self.lock.lock()
      self.pendingEnd = true
      self.lock.unlock()
      self.interface?.dismissTemplate(animated: true, completion: nil)
      self.onAction?()
    }
    let cancel = CPAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
      self?.interface?.dismissTemplate(animated: true, completion: nil)
    }
    let alert = CPAlertTemplate(titleVariants: ["End this drive?"], actions: [end, cancel])
    controller.presentTemplate(alert, animated: true, completion: nil)
  }

  /// Recent destinations from the phone. An address cannot be typed on the car screen in this kind of app.
  private func showDestinations() {
    guard let controller = interface, let s = state else { return }
    var rows: [CPListItem] = []
    if s.dest != nil {
      let remove = CPListItem(text: "Remove destination", detailText: s.dest?.name)
      remove.handler = { [weak self] _, done in
        self?.pick("{\"clear\":true}")
        done()
      }
      rows.append(remove)
    }
    for place in (s.recents ?? []).prefix(8) {
      let row = CPListItem(text: place.name, detailText: place.address)
      row.handler = { [weak self] _, done in
        let payload: [String: Any] = ["name": place.name, "address": place.address, "lat": place.lat, "lon": place.lon]
        if let data = try? JSONSerialization.data(withJSONObject: payload), let json = String(data: data, encoding: .utf8) {
          self?.pick(json)
        }
        done()
      }
      rows.append(row)
    }
    let list = CPListTemplate(title: "Can I make it?", sections: [CPListSection(items: rows)])
    list.emptyViewTitleVariants = ["No recent destinations"]
    list.emptyViewSubtitleVariants = ["Add a destination on the phone first"]
    controller.pushTemplate(list, animated: true, completion: nil)
  }

  private func pick(_ json: String) {
    lock.lock()
    pendingDestination = json
    lock.unlock()
    interface?.popToRootTemplate(animated: true, completion: nil)
    onAction?()
  }
}
