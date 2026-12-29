/// Auto-Update aus den GitHub-Releases, wie bei den anderen Denn's-Apps.
library;

import 'dart:async';
import 'dart:convert';
import 'dart:ffi';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:dio/dio.dart';
import 'package:material_ui/material_ui.dart';
import 'package:open_filex/open_filex.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:pub_semver/pub_semver.dart';

const _releaseApi =
    'https://api.github.com/repos/Cooper81/Denns-Schocken/releases/latest';

/// Nur Dateien von dieser Adresse werden geladen.
const _downloadBase =
    'https://github.com/Cooper81/Denns-Schocken/releases/download/';

final _dio = Dio(
  BaseOptions(
    connectTimeout: const Duration(seconds: 10),
    receiveTimeout: const Duration(seconds: 30),
    headers: {'User-Agent': 'DennsSchocken'},
  ),
);

class AppUpdate {
  const AppUpdate(this.version, this.fileName, this.file, this.checksums);

  final Version version;
  final String fileName;
  final String file;
  final String checksums;
}

/// Ein Update muss dieselbe Variante sein wie die laufende App.
String? _suffix() => switch (Abi.current()) {
  Abi.androidArm => '-android-armeabi-v7a.apk',
  Abi.androidArm64 => '-android-arm64-v8a.apk',
  _ => null,
};

/// `null`, wenn die App aktuell ist oder das Release nicht passt.
AppUpdate? findUpdate(
  Map<String, dynamic> release,
  String installed,
  String suffix,
) {
  Version? parse(String text) {
    try {
      return Version.parse(text.startsWith('v') ? text.substring(1) : text);
    } on FormatException {
      return null;
    }
  }

  final version = parse('${release['tag_name']}');
  final current = parse(installed);
  if (version == null || current == null || version <= current) return null;

  String? name, file, sums;
  for (final asset in (release['assets'] as List<dynamic>? ?? const [])) {
    final url = '${(asset as Map)['browser_download_url']}';
    if (!url.startsWith(_downloadBase)) continue;
    final assetName = '${asset['name']}';
    if (assetName.endsWith(suffix)) {
      name = assetName;
      file = url;
    } else if (assetName == 'SHA256SUMS.txt') {
      sums = url;
    }
  }
  if (name == null || file == null || sums == null) return null;
  return AppUpdate(version, p.basename(name), file, sums);
}

/// Jede Zeile enthält Prüfsumme und Dateiname.
String? checksumOf(String fileName, String sums) {
  for (final line in const LineSplitter().convert(sums)) {
    final parts = line.trim().split(RegExp(r'\s+\*?'));
    if (parts.length == 2 && parts[1] == fileName && parts[0].length == 64) {
      return parts[0].toLowerCase();
    }
  }
  return null;
}

/// Sucht beim Start. Ohne Netz oder ohne Release passiert nichts.
Future<void> checkForUpdate(BuildContext context) async {
  final suffix = _suffix();
  if (suffix == null) return;
  AppUpdate? update;
  try {
    final response = await _dio.get<String>(
      _releaseApi,
      options: Options(responseType: ResponseType.plain),
    );
    final info = await PackageInfo.fromPlatform();
    update = findUpdate(
      jsonDecode(response.data ?? '') as Map<String, dynamic>,
      info.version,
      suffix,
    );
  } on Exception {
    return;
  }
  if (update == null || !context.mounted) return;
  await showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) => _UpdateDialog(update!),
  );
}

class _UpdateDialog extends StatefulWidget {
  const _UpdateDialog(this.update);

  final AppUpdate update;

  @override
  State<_UpdateDialog> createState() => _UpdateDialogState();
}

class _UpdateDialogState extends State<_UpdateDialog> {
  double? _progress;
  String? _error;

  Future<void> _install() async {
    setState(() {
      _progress = 0;
      _error = null;
    });
    final update = widget.update;
    try {
      final cache = await getTemporaryDirectory();
      final folder = Directory(p.join(cache.path, 'updates'));
      if (folder.existsSync()) await folder.delete(recursive: true);
      await folder.create(recursive: true);
      final file = File(p.join(folder.path, update.fileName));

      final sums = await _dio.get<String>(
        update.checksums,
        options: Options(responseType: ResponseType.plain),
      );
      final expected = checksumOf(update.fileName, sums.data ?? '');
      if (expected == null) throw const FormatException();
      await _dio.download(
        update.file,
        file.path,
        onReceiveProgress: (received, total) {
          if (total > 0 && mounted) {
            setState(() => _progress = received / total);
          }
        },
      );
      if ('${await sha256.bind(file.openRead()).first}' != expected) {
        await file.delete();
        throw const FormatException();
      }
      // Android fragt selbst nach und installiert über die alte Version.
      final result = await OpenFilex.open(
        file.path,
        type: 'application/vnd.android.package-archive',
      );
      if (result.type != ResultType.done) throw const FormatException();
      if (mounted) setState(() => _progress = null);
    } on Exception {
      if (!mounted) return;
      setState(() {
        _progress = null;
        _error = 'Das Update hat nicht geklappt. Versuche es noch einmal.';
      });
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    icon: Image.asset('assets/logo.png', height: 96),
    title: Text('Version ${widget.update.version} ist da'),
    content: _progress != null
        ? LinearProgressIndicator(value: _progress)
        : Text(_error ?? 'Jetzt laden und installieren?'),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('Später'),
      ),
      FilledButton(
        onPressed: _progress == null ? () => unawaited(_install()) : null,
        child: const Text('Aktualisieren'),
      ),
    ],
  );
}
