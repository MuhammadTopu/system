-- CreateTable
CREATE TABLE "ai_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "api_key_encrypted" TEXT,
    "fallback_api_key_encrypted" TEXT,
    "model_name" TEXT,
    "endpoint" TEXT,
    "updated_by" TEXT,

    CONSTRAINT "ai_settings_pkey" PRIMARY KEY ("id")
);
