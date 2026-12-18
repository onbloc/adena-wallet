# Run with: ruby fastlane/test/store_build_number_test.rb
require 'minitest/autorun'
require_relative '../lib/store_build_number'

class StoreBuildNumberTest < Minitest::Test
  Upload = Struct.new(:cf_build_version, :state, keyword_init: true)

  # Listed newest first, the order App Store Connect returns for -uploadedDate.
  def uploads(*rows)
    rows.map { |version, state| Upload.new(cf_build_version: version, state: state) }
  end

  def test_newer_failed_lower_upload_does_not_hide_higher_complete_build
    latest = StoreBuildNumber.highest_testflight(uploads(['205', 'FAILED'], ['210', 'COMPLETE']))

    assert_equal 210, latest
    refute StoreBuildNumber.newer?('208', latest)
    assert StoreBuildNumber.newer?('211', latest)
  end

  def test_newer_lower_complete_upload_does_not_hide_higher_build
    assert_equal 210, StoreBuildNumber.highest_testflight(uploads(['150', 'COMPLETE'], ['210', 'COMPLETE']))
  end

  def test_processing_build_counts
    assert_equal 221, StoreBuildNumber.highest_testflight(uploads(['221', 'PROCESSING'], ['210', 'COMPLETE']))
  end

  def test_failed_only_and_empty_mean_no_build
    assert_equal 0, StoreBuildNumber.highest_testflight(uploads(['300', 'FAILED']))
    assert_equal 0, StoreBuildNumber.highest_testflight([])
  end

  def test_same_number_is_not_newer
    refute StoreBuildNumber.newer?('210', 210)
  end
end
