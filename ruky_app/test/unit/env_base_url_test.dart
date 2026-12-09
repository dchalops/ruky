import 'package:flutter_test/flutter_test.dart';
import 'package:ruky_app/core/config/env.dart';

void main() {
  test('a saved server address keeps only scheme, host and port', () {
    expect(Env.normalizeBaseUrl('https://api.ruky.kuntur.tech/api/v1'), 'https://api.ruky.kuntur.tech');
    expect(Env.normalizeBaseUrl('api.ruky.kuntur.tech/'), 'https://api.ruky.kuntur.tech');
    expect(Env.normalizeBaseUrl('http://10.0.2.2:8000/api'), 'http://10.0.2.2:8000');
    expect(Env.normalizeBaseUrl('  '), isNull);
    expect(Env.normalizeBaseUrl('nada'), isNull);
  });
}
