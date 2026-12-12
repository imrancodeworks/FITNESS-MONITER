import type { DietPreference, FitnessGoal } from "@prisma/client";

export type MealSlot = { slot: string; name: string; foods: string[]; calories: number; proteinGrams: number; carbsGrams: number; fatGrams: number };
export type DietInput = { fitnessGoal: FitnessGoal; dietPreference: DietPreference; dailyCalories: number; meals: MealSlot[] };
export interface DietRecommendationProvider { recommend(input: Omit<DietInput, "meals">): Promise<MealSlot[]> }

/**
 * Deterministic manual template seam. A future local Phase 2 adapter can call a
 * Python/Scikit-Learn process over a private local interface and implement this
 * provider without changing persisted plans or the UI. No cloud inference.
 */
export const manualDietProvider: DietRecommendationProvider = {
  async recommend(input) {
    const options: Record<DietPreference, string[]> = {
      VEG: ["dal", "paneer", "curd", "vegetables"], NON_VEG: ["eggs or chicken", "rice", "vegetables"],
      EGGETARIAN: ["eggs", "dal", "curd", "vegetables"], VEGAN: ["tofu", "beans", "whole grains", "vegetables"],
    };
    const names = ["Breakfast", "Lunch", "Snack", "Dinner"];
    const calories = [0.25, 0.35, 0.15, 0.25].map((ratio) => Math.round(input.dailyCalories * ratio));
    return names.map((slot, index) => ({ slot, name: slot, foods: options[input.dietPreference], calories: calories[index]!, proteinGrams: 0, carbsGrams: 0, fatGrams: 0 }));
  },
};

export function calculateBmi(heightCm: number | null | undefined, weightKg: number | null | undefined): number | null {
  if (!heightCm || !weightKg || heightCm < 50 || heightCm > 260 || weightKg < 20 || weightKg > 350) return null;
  return Math.round((weightKg / ((heightCm / 100) ** 2)) * 10) / 10;
}

export function validateMealSlots(value: unknown): value is MealSlot[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) return false;
  return value.every((m) => m && typeof m === "object" && typeof m.slot === "string" && m.slot.length <= 40 && typeof m.name === "string" && m.name.length <= 100 && Array.isArray(m.foods) && m.foods.length <= 20 && m.foods.every((f: unknown) => typeof f === "string" && f.length <= 100) && [m.calories, m.proteinGrams, m.carbsGrams, m.fatGrams].every((n) => Number.isInteger(n) && n >= 0 && n <= 10000));
}
