// Reads audio files with Apple's own speech recognizer (the one the iPhone uses) so the voice test can score "what the phone
// would have heard". Usage: swift scripts/apple-transcribe.swift [--hints "a|b|c"] [--server] file1.wav file2.wav …
// Prints one JSON object per file: {"file": "...", "text": "..."} (or "error"). On-device unless --server is given.
import Foundation
import Speech

var hints: [String] = []
var useServer = false
var files: [String] = []
var args = Array(CommandLine.arguments.dropFirst())
while !args.isEmpty {
  let a = args.removeFirst()
  if a == "--hints", !args.isEmpty { hints = args.removeFirst().split(separator: "|").map(String.init) }
  else if a == "--server" { useServer = true }
  else { files.append(a) }
}

func out(_ file: String, text: String? = nil, error: String? = nil) {
  var o: [String: String] = ["file": file]
  if let text { o["text"] = text }
  if let error { o["error"] = error }
  if let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) { print(s) }
}

let auth = DispatchSemaphore(value: 0)
var status = SFSpeechRecognizerAuthorizationStatus.notDetermined
SFSpeechRecognizer.requestAuthorization { s in status = s; auth.signal() }
auth.wait()
guard status == .authorized else { for f in files { out(f, error: "speech recognition not allowed (status \(status.rawValue)) — allow Terminal in System Settings → Privacy → Speech Recognition") }; exit(0) }
guard let rec = SFSpeechRecognizer(locale: Locale(identifier: "en-US")), rec.isAvailable else { for f in files { out(f, error: "recognizer unavailable") }; exit(0) }

for f in files {
  let req = SFSpeechURLRecognitionRequest(url: URL(fileURLWithPath: f))
  req.shouldReportPartialResults = false
  req.contextualStrings = hints
  if !useServer { req.requiresOnDeviceRecognition = rec.supportsOnDeviceRecognition }
  let done = DispatchSemaphore(value: 0)
  var final: String? = nil
  var err: String? = nil
  let task = rec.recognitionTask(with: req) { result, error in
    if let result, result.isFinal { final = result.bestTranscription.formattedString; done.signal() }
    else if let error { err = error.localizedDescription; done.signal() }
  }
  if done.wait(timeout: .now() + 60) == .timedOut { task.cancel(); err = "timed out" }
  out(f, text: final, error: final == nil ? (err ?? "no words") : nil)
}
