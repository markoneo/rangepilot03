Pod::Spec.new do |s|
  s.name           = 'RangePilotCar'
  s.version        = '1.0.0'
  s.summary        = 'Range Pilot on the CarPlay screen'
  s.description    = 'The CarPlay screen of Range Pilot (driving task app) and the scene delegates it needs.'
  s.license        = 'UNLICENSED'
  s.author         = 'Artcomp'
  s.homepage       = 'https://rangepilot.net'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.4'
  s.source         = { git: 'https://github.com/markoneo/rangepilot03' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'CarPlay', 'UIKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift}"
end
