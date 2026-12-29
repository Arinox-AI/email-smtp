<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Lead;

/**
 * Talks to api.hunter.io and nowhere else. No company website is ever opened from here.
 * https://hunter.io/api-documentation/v2
 */
final class HunterClient
{
    private const BASE = 'https://api.hunter.io/v2/';

    /** @var callable(string, string, string[], ?string): array{int, string} */
    private $transport;

    public function __construct(?callable $transport = null)
    {
        $this->transport = $transport ?? $this->curl(...);
    }

    /**
     * @return list<array{name: string, domain: string, people: int}>
     */
    public function companies(string $key, string $industry, string $country, ?string $city): array
    {
        $place = ['country' => strtoupper($country)];
        if (null !== $city && '' !== trim($city)) {
            $place['city'] = trim(str_replace(',', ' ', $city));
        }

        $data = $this->request($key, 'POST', 'discover', [
            'industry'              => ['include' => [$industry]],
            'headquarters_location' => ['include' => [$place]],
        ]);

        $companies = [];
        foreach ($data['data'] ?? [] as $row) {
            $domain = strtolower((string) ($row['domain'] ?? ''));
            if ($this->isDomain($domain)) {
                $companies[] = [
                    'name'   => (string) ($row['organization'] ?? $domain),
                    'domain' => $domain,
                    'people' => (int) ($row['emails_count']['personal'] ?? 0),
                ];
            }
        }

        return $companies;
    }

    /**
     * Named people whose address Hunter saw published and has verified. Decision makers first.
     *
     * @return list<array{email: string, firstname: string, lastname: string, position: string, source: string}>
     */
    public function people(string $key, string $domain, int $max): array
    {
        if (!$this->isDomain($domain)) {
            throw new \InvalidArgumentException('That is not a company domain.');
        }

        $data = $this->request($key, 'GET', 'domain-search?'.http_build_query(['domain' => $domain, 'type' => 'personal', 'limit' => 10]));

        $rows = array_filter($data['data']['emails'] ?? [], static fn (array $row): bool => 'personal' === ($row['type'] ?? '')
            && 'valid' === ($row['verification']['status'] ?? '')
            && !empty($row['sources'])
            && false !== filter_var($row['value'] ?? '', FILTER_VALIDATE_EMAIL));

        $rank = static fn (array $row): array => [
            empty($row['decision_maker']) ? 0 : 1,
            ['executive' => 2, 'senior' => 1][$row['seniority'] ?? ''] ?? 0,
            (int) ($row['confidence'] ?? 0),
        ];
        usort($rows, static fn (array $a, array $b): int => $rank($b) <=> $rank($a));

        return array_map(static fn (array $row): array => [
            'email'     => strtolower($row['value']),
            'firstname' => (string) ($row['first_name'] ?? ''),
            'lastname'  => (string) ($row['last_name'] ?? ''),
            'position'  => (string) ($row['position'] ?? ''),
            'source'    => (string) ($row['sources'][0]['uri'] ?? ''),
        ], array_slice($rows, 0, $max));
    }

    private function isDomain(string $domain): bool
    {
        return 1 === preg_match('/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/', $domain);
    }

    /**
     * @param array<string, mixed>|null $body
     *
     * @return array<string, mixed>
     */
    private function request(string $key, string $method, string $path, ?array $body = null): array
    {
        $headers = ['X-API-KEY: '.$key, 'Accept: application/json', 'Content-Type: application/json'];

        [$status, $raw] = ($this->transport)($method, self::BASE.$path, $headers, null === $body ? null : json_encode($body, JSON_THROW_ON_ERROR));
        $data           = json_decode($raw, true);

        if ($status >= 300 || !is_array($data)) {
            throw new \RuntimeException('Hunter: '.($data['errors'][0]['details'] ?? "request failed with status $status."));
        }

        return $data;
    }

    /**
     * @param string[] $headers
     *
     * @return array{int, string}
     */
    private function curl(string $method, string $url, array $headers, ?string $body): array
    {
        $handle = curl_init($url);
        curl_setopt_array($handle, [
            CURLOPT_CUSTOMREQUEST  => $method,
            CURLOPT_HTTPHEADER     => $headers,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS      => CURLPROTO_HTTPS,
            CURLOPT_TIMEOUT        => 30,
        ]);
        if (null !== $body) {
            curl_setopt($handle, CURLOPT_POSTFIELDS, $body);
        }
        $raw = curl_exec($handle);
        if (false === $raw) {
            throw new \RuntimeException('Hunter could not be reached: '.curl_error($handle));
        }

        return [(int) curl_getinfo($handle, CURLINFO_HTTP_CODE), (string) $raw];
    }
}
