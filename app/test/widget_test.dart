import 'package:denns_schocken/update.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const base = 'https://github.com/Cooper81/Denns-Schocken/releases/download/';
  const suffix = '-android-arm64-v8a.apk';
  Map<String, dynamic> release(String tag, [String from = base]) => {
    'tag_name': tag,
    'assets': [
      for (final name in ['schocken$suffix', 'SHA256SUMS.txt'])
        {'name': name, 'browser_download_url': '$from$tag/$name'},
    ],
  };

  test('nur neuere Versionen', () {
    expect(findUpdate(release('v1.1.0'), '1.0.0', suffix), isNotNull);
    expect(findUpdate(release('v1.0.0'), '1.0.0', suffix), isNull);
  });

  test('keine Dateien von fremden Adressen', () {
    expect(
      findUpdate(release('v2.0.0', 'https://example.com/'), '1.0.0', suffix),
      isNull,
    );
  });

  test('Prüfsumme zur Datei', () {
    final sum = 'a' * 64;
    expect(checksumOf('x.apk', '$sum  x.apk'), sum);
    expect(checksumOf('y.apk', '$sum  x.apk'), isNull);
  });
}
