import UIKit

@main final class TapFixture: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    private let result = UILabel()
    private var firstCount = 0
    private var secondCount = 0

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let root = UIViewController()
        root.view.backgroundColor = .white
        let finish = button("Finish audit", id: "finish-audit", action: #selector(finishAudit))
        let confirm = button("Confirm", id: "confirm-audit", action: #selector(confirmAudit))
        let decoy = button("Wrong target", id: "wrong-target", action: #selector(wrongTarget))
        result.text = "Ready"
        result.textColor = .black
        result.accessibilityIdentifier = "audit-result"
        result.translatesAutoresizingMaskIntoConstraints = false
        [finish, confirm, decoy, result].forEach { root.view.addSubview($0) }
        NSLayoutConstraint.activate([
            finish.centerXAnchor.constraint(equalTo: root.view.centerXAnchor),
            finish.centerYAnchor.constraint(equalTo: root.view.centerYAnchor, constant: -20),
            finish.widthAnchor.constraint(equalToConstant: 170),
            finish.heightAnchor.constraint(equalToConstant: 72),
            confirm.trailingAnchor.constraint(equalTo: root.view.trailingAnchor, constant: -14),
            confirm.bottomAnchor.constraint(equalTo: root.view.safeAreaLayoutGuide.bottomAnchor, constant: -32),
            confirm.widthAnchor.constraint(equalToConstant: 152),
            confirm.heightAnchor.constraint(equalToConstant: 68),
            decoy.leadingAnchor.constraint(equalTo: root.view.leadingAnchor, constant: 88),
            decoy.topAnchor.constraint(equalTo: root.view.topAnchor, constant: 34),
            decoy.widthAnchor.constraint(equalToConstant: 116),
            decoy.heightAnchor.constraint(equalToConstant: 63),
            result.centerXAnchor.constraint(equalTo: root.view.centerXAnchor),
            result.topAnchor.constraint(equalTo: finish.bottomAnchor, constant: 14),
        ])
        let host = UIWindow(frame: UIScreen.main.bounds)
        host.rootViewController = root
        window = host
        host.makeKeyAndVisible()
        return true
    }

    private func button(_ title: String, id: String, action: Selector) -> UIButton {
        let button = UIButton(type: .system)
        button.setTitle(title, for: .normal)
        button.accessibilityIdentifier = id
        button.backgroundColor = .systemYellow
        button.translatesAutoresizingMaskIntoConstraints = false
        button.addTarget(self, action: action, for: .touchUpInside)
        return button
    }

    @objc private func finishAudit() {
        firstCount += 1
        result.text = "First \(firstCount)"
    }

    @objc private func confirmAudit() {
        secondCount += 1
        result.text = "Completed \(firstCount),\(secondCount)"
    }

    @objc private func wrongTarget() { result.text = "Wrong target" }
}
