import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

import 'update.dart';

/// Die App zeigt dieselbe Seite wie der Browser. So spielen alle immer mit
/// derselben Version zusammen; nur die Hülle braucht eigene Updates.
const gameUrl = 'https://cooper81.github.io/Denns-Schocken/';
const background = Color(0xFF05060D);

void main() {
  runApp(
    MaterialApp(
      title: "Denn's Schocken",
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        brightness: Brightness.dark,
        colorSchemeSeed: const Color(0xFF8B5CF6),
        scaffoldBackgroundColor: background,
      ),
      home: const GamePage(),
    ),
  );
}

class GamePage extends StatefulWidget {
  const GamePage({super.key});

  @override
  State<GamePage> createState() => _GamePageState();
}

class _GamePageState extends State<GamePage> {
  late final WebViewController _web;
  bool _loading = true;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(background)
      ..setNavigationDelegate(
        NavigationDelegate(
          // Die App zeigt nur das Spiel, keine anderen Seiten.
          onNavigationRequest: (request) => request.url.startsWith(gameUrl)
              ? NavigationDecision.navigate
              : NavigationDecision.prevent,
          onPageStarted: (_) => setState(() {
            _loading = true;
            _failed = false;
          }),
          onPageFinished: (_) {
            // In der App gibt es keinen Protokoll-Knopf, im Browser schon.
            unawaited(
              _web.runJavaScript(
                "document.getElementById('bProtokoll').hidden = true",
              ),
            );
            setState(() => _loading = false);
          },
          onWebResourceError: (error) {
            if (error.isForMainFrame ?? false) setState(() => _failed = true);
          },
        ),
      );
    final platform = _web.platform;
    if (platform is AndroidWebViewController) {
      unawaited(platform.setMediaPlaybackRequiresUserGesture(false));
    }
    unawaited(_web.loadRequest(Uri.parse(gameUrl)));
    WidgetsBinding.instance.addPostFrameCallback((_) => checkForUpdate(context));
  }

  Future<void> _confirmExit() async {
    final leave = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Schocken beenden?'),
        content: const Text('Ein laufendes Spiel verlässt du damit.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Weiterspielen'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Beenden'),
          ),
        ],
      ),
    );
    if (leave ?? false) await SystemNavigator.pop();
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: false,
    onPopInvokedWithResult: (didPop, _) {
      if (!didPop) unawaited(_confirmExit());
    },
    child: Scaffold(
      body: SafeArea(
        child: _failed
            ? Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Text('Keine Verbindung zum Spiel.'),
                    const SizedBox(height: 16),
                    FilledButton(
                      onPressed: () {
                        setState(() => _failed = false);
                        unawaited(_web.loadRequest(Uri.parse(gameUrl)));
                      },
                      child: const Text('Erneut versuchen'),
                    ),
                  ],
                ),
              )
            : Stack(
                children: [
                  WebViewWidget(controller: _web),
                  if (_loading)
                    Center(
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Image.asset('assets/logo.png', width: 240),
                          const SizedBox(height: 24),
                          const CircularProgressIndicator(),
                        ],
                      ),
                    ),
                ],
              ),
      ),
    ),
  );
}
