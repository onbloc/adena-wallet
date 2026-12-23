# Build-number rules for the upload lanes, kept out of the Fastfile so they can be tested without fastlane.
module StoreBuildNumber
  # Upload states that hold a build number; a FAILED upload never reaches testers.
  TESTFLIGHT_STATES = %w[PROCESSING COMPLETE].freeze

  module_function

  # Highest build TestFlight holds, regardless of upload order.
  def highest_testflight(uploads)
    uploads.select { |upload| TESTFLIGHT_STATES.include?(upload.state) }
           .map { |upload| upload.cf_build_version.to_i }
           .max || 0
  end

  def newer?(build, latest)
    build.to_i > latest.to_i
  end
end
