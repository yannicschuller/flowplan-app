require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'FlowplanCalls'
  s.version        = package['version']
  s.summary        = package['description']
  s.description    = package['description']
  s.license        = package['license']
  s.author         = package['author']
  s.homepage       = package['homepage']
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/yannicschuller/flowplan-app.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  # The relay's decryption of a ring (FlowplanPushOpen, modules/flowplan-push).
  s.dependency 'FlowplanPush'
  s.frameworks = 'CallKit', 'PushKit', 'AVFAudio', 'WebKit'

  s.source_files = "**/*.{h,m,swift}"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
