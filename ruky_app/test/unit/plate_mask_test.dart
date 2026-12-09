import 'package:flutter_test/flutter_test.dart';
import 'package:ruky_app/core/utils/plate_mask.dart';

void main() {
  test('shows only the first and last character of the plate', () {
    expect(maskPlate('PBA-1234'), 'P••-•••4');
    expect(maskPlate('PBN5502'), 'P•••••2');
    expect(maskPlate(' abc 123 '), 'a•• ••3');
  });

  test('is idempotent and tolerates short or missing plates', () {
    expect(maskPlate(maskPlate('PBA-1234')), 'P••-•••4');
    expect(maskPlate('AB'), 'AB');
    expect(maskPlate(null), isNull);
  });
}
