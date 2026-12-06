# Homebrew formula template.
# 1. Publish to npm (`npm publish`).
# 2. Create a tap repo, e.g. github.com/<you>/homebrew-tap, and put this file in Formula/.
# 3. Fill in `url` and `sha256` (shasum -a 256 of the npm tarball).
# Users then run: brew install <you>/tap/phonedeck
class Phonedeck < Formula
  desc "Turn the phone you already have into a Stream Deck for your computer"
  homepage "https://github.com/howcontent/phonedeck"
  url "https://registry.npmjs.org/phonedeck/-/phonedeck-0.1.0.tgz"
  sha256 "REPLACE_WITH_TARBALL_SHA256"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink Dir["#{libexec}/bin/*"]
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/phonedeck --version")
  end
end
