class Rating {
  const Rating({
    required this.id,
    required this.bookingId,
    required this.score,
    this.comment,
    this.tipAmount,
    this.createdAt,
  });

  final String id;
  final String bookingId;
  final int score;
  final String? comment;
  final double? tipAmount;
  final DateTime? createdAt;

  factory Rating.fromJson(Map<String, dynamic> json) {
    return Rating(
      id: json['id'] as String,
      bookingId: json['bookingId'] as String,
      score: json['score'] as int,
      comment: json['comment'] as String?,
      tipAmount: switch (json['tipAmount']) {
        final num n => n.toDouble(),
        final String s => double.tryParse(s),
        _ => null,
      },
      createdAt: json['createdAt'] != null
          ? DateTime.parse(json['createdAt'] as String)
          : null,
    );
  }
}
