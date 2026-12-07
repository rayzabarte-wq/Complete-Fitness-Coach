-- Daily nutrition targets: each person's activity level and calorie goal.
-- Defaults (LIGHT, STANDARD) give the original 26 kcal per kg, so existing
-- accounts see the same calorie target they would have before.
CREATE TYPE "NutritionActivity" AS ENUM ('SEDENTARY', 'LIGHT', 'MODERATE', 'VERY', 'EXTRA');
CREATE TYPE "NutritionGoal" AS ENUM ('FAT_LOSS', 'STANDARD', 'MUSCLE_GAIN');

ALTER TABLE "User" ADD COLUMN "nutritionActivity" "NutritionActivity" NOT NULL DEFAULT 'LIGHT';
ALTER TABLE "User" ADD COLUMN "nutritionGoal" "NutritionGoal" NOT NULL DEFAULT 'STANDARD';
