require 'json'

# The app version, from package.json like versionName in android/app/build.gradle.
module AppVersion
  def self.read
    JSON.parse(File.read(File.expand_path('../../package.json', __dir__))).fetch('version')
  end
end
