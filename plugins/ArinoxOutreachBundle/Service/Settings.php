<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Service;

use Mautic\IntegrationsBundle\Helper\IntegrationsHelper;
use Mautic\PluginBundle\Entity\Integration;
use MauticPlugin\ArinoxOutreachBundle\Integration\ArinoxOutreachIntegration;

final class Settings
{
    public function __construct(private IntegrationsHelper $integrations)
    {
    }

    /**
     * @return array<string, mixed>
     */
    public function keys(): array
    {
        return $this->integration()->getApiKeys();
    }

    public function perDay(): int
    {
        $value = $this->features()['per_day'] ?? null;

        return null === $value || '' === $value ? 2 : max(0, min(50, (int) $value));
    }

    public function paused(): bool
    {
        return !empty($this->features()['paused']);
    }

    /**
     * @return string[]
     */
    public function countries(): array
    {
        $codes = preg_split('/[\s,]+/', strtoupper((string) ($this->features()['countries'] ?? '')), -1, PREG_SPLIT_NO_EMPTY);

        return $codes ? array_values(array_filter($codes, static fn (string $code): bool => 2 === strlen($code))) : ['IN', 'US', 'GB'];
    }

    /**
     * @return array<string, mixed>
     */
    private function features(): array
    {
        return $this->integration()->getFeatureSettings()['integration'] ?? [];
    }

    private function integration(): Integration
    {
        try {
            $integration = $this->integrations->getIntegration(ArinoxOutreachIntegration::NAME)->getIntegrationConfiguration();
        } catch (\Exception) {
            throw new \RuntimeException('Arinox Outreach is not set up. Open Settings, then Plugins, and turn it on.');
        }
        if (!$integration->getIsPublished()) {
            throw new \RuntimeException('Arinox Outreach is turned off. Open Settings, then Plugins, and turn it on.');
        }

        return $integration;
    }
}
