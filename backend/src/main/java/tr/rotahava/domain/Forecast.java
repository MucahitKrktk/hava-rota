package tr.rotahava.domain;

public record Forecast(Condition condition, Double temperatureC, Integer precipitationProbabilityPercent,
        Integer weatherCode, Double precipitationMm, Double snowfallCm, Double windGustKmh, Double visibilityMeters) {
    public static final Forecast UNAVAILABLE = new Forecast(Condition.UNAVAILABLE, null, null);

    public Forecast(Condition condition, Double temperatureC, Integer precipitationProbabilityPercent) {
        this(condition, temperatureC, precipitationProbabilityPercent, null, null, null, null, null);
    }

    public int displayPriority() {
        if (condition == Condition.UNAVAILABLE) return -1;
        if (condition.displayPriority() >= 2) return 10 + condition.displayPriority();
        if (visibilityMeters != null && visibilityMeters < 1000) return 4;
        if (windGustKmh != null && windGustKmh >= 50) return 3;
        if (temperatureC != null && temperatureC < 0) return 2;
        return condition.displayPriority();
    }

    public enum Condition {
        UNAVAILABLE(-1),
        CLEAR(0),
        CLOUDY(1),
        FOG(2),
        RAIN(3),
        SNOW(4),
        FREEZING_RAIN(5),
        THUNDERSTORM(6);

        private final int displayPriority;

        Condition(int displayPriority) {
            this.displayPriority = displayPriority;
        }

        public int displayPriority() {
            return displayPriority;
        }
    }
}
