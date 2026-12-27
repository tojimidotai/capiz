import CryptoKit
import Foundation
import Security

/// Capiz (security round, sec-build-7): before Capiz runs the bundled Hermes CLI (`gateway ensure`), it checks
/// that Hermes Agent.app is signed by Nous Research (Developer ID, team 763K57MW7Z) and that the CLI script is the file
/// that signature seals: Developer ID signature + requirement (executable and code directory validated) → the code
/// directory's resource slot → the hash of `_CodeSignature/CodeResources` → that file's `files2` entry for
/// `Resources/agent-payload/bin/hermes` → the CLI's SHA-256. (Validating all 80 000 resources would take minutes.)
enum EngineSignature {
    static let appPath = "/Applications/Hermes Agent.app"
    static let teamIdentifier = "763K57MW7Z"
    static let cliSealKey = "Resources/agent-payload/bin/hermes"

    /// nil when the CLI at `cliPath` is Hermes Agent.app's sealed CLI, else a short reason.
    static func problem(cliPath: String) -> String? {
        guard cliPath == appPath + "/Contents/" + cliSealKey else { return "unexpected CLI path" }
        var staticCode: SecStaticCode?
        guard SecStaticCodeCreateWithPath(URL(fileURLWithPath: appPath) as CFURL, [], &staticCode) == errSecSuccess,
              let code = staticCode else { return "no code signature" }
        var requirement: SecRequirement?
        let text = "anchor apple generic and certificate leaf[subject.OU] = \"\(teamIdentifier)\""
        guard SecRequirementCreateWithString(text as CFString, [], &requirement) == errSecSuccess, let requirement else {
            return "requirement unavailable"
        }
        let status = SecStaticCodeCheckValidity(code, SecCSFlags(rawValue: kSecCSDoNotValidateResources), requirement)
        guard status == errSecSuccess else { return "not a valid Nous Research signature (\(status))" }
        var info: CFDictionary?
        // "CodeDirectory" is kSecCodeInfoCodeDirectory (an internal key Swift does not export).
        guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSInternalInformation), &info) == errSecSuccess,
              let dict = info as? [String: Any], let directory = dict["CodeDirectory"] as? Data else {
            return "code directory unavailable"
        }
        guard let resourceSlot = resourceSlotHash(codeDirectory: directory) else { return "code directory unreadable" }
        let resourcesPath = appPath + "/Contents/_CodeSignature/CodeResources"
        guard let resourcesData = FileManager.default.contents(atPath: resourcesPath) else { return "sealed resource list missing" }
        let resourcesDigest: Data = resourceSlot.type == 1 ? Data(Insecure.SHA1.hash(data: resourcesData)) : Data(SHA256.hash(data: resourcesData))
        guard resourcesDigest.prefix(resourceSlot.hash.count) == resourceSlot.hash else { return "sealed resource list does not match the signature" }
        guard let plist = try? PropertyListSerialization.propertyList(from: resourcesData, format: nil) as? [String: Any],
              let files2 = plist["files2"] as? [String: Any], let entry = files2[cliSealKey] as? [String: Any],
              let sealed = entry["hash2"] as? Data else { return "the CLI is not sealed" }
        guard let cli = FileManager.default.contents(atPath: cliPath) else { return "the CLI is unreadable" }
        return Data(SHA256.hash(data: cli)) == sealed ? nil : "the CLI does not match its seal"
    }

    /// The resource-directory special slot (-3) of a CodeDirectory blob (big-endian fields), with its hash type.
    static func resourceSlotHash(codeDirectory cd: Data) -> (hash: Data, type: UInt8)? {
        let bytes = [UInt8](cd)
        guard bytes.count >= 40 else { return nil }
        func u32(_ offset: Int) -> Int { Int(bytes[offset]) << 24 | Int(bytes[offset + 1]) << 16 | Int(bytes[offset + 2]) << 8 | Int(bytes[offset + 3]) }
        guard u32(0) == 0xFADE0C02 else { return nil }   // CSMAGIC_CODEDIRECTORY
        let hashOffset = u32(16), nSpecial = u32(24)
        let hashSize = Int(bytes[36]), hashType = bytes[37]
        guard nSpecial >= 3, hashSize > 0 else { return nil }
        let start = hashOffset - 3 * hashSize
        guard start >= 0, start + hashSize <= bytes.count else { return nil }
        return (Data(bytes[start..<(start + hashSize)]), hashType)
    }
}
