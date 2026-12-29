<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Service;

use Symfony\Component\DependencyInjection\Attribute\Autowire;

/**
 * Remembers which messages were handled and when people were last released.
 */
final class State
{
    private string $file;

    public function __construct(#[Autowire('%kernel.logs_dir%')] string $directory)
    {
        $this->file = rtrim($directory, '/').'/arinox_outreach_state.json';
    }

    public function seen(string $messageId): bool
    {
        return isset($this->read()['seen'][sha1($messageId)]);
    }

    public function markSeen(string $messageId): void
    {
        $data                             = $this->read();
        $data['seen'][sha1($messageId)] = time();
        // The mailbox is only read 14 days back, so older entries can go.
        $data['seen'] = array_filter($data['seen'], static fn (int $at): bool => $at > time() - 30 * 86400);
        $this->write($data);
    }

    public function releasedOn(): ?string
    {
        return $this->read()['released_on'] ?? null;
    }

    public function setReleasedOn(string $day): void
    {
        $this->write(['released_on' => $day] + $this->read());
    }

    /**
     * @return array<string, mixed>
     */
    private function read(): array
    {
        if (!is_file($this->file)) {
            return [];
        }
        $data = json_decode((string) file_get_contents($this->file), true);
        if (!is_array($data)) {
            throw new \RuntimeException("The file {$this->file} is damaged.");
        }

        return $data;
    }

    /**
     * @param array<string, mixed> $data
     */
    private function write(array $data): void
    {
        $temporary = $this->file.'.'.getmypid();
        if (false === file_put_contents($temporary, json_encode($data, JSON_THROW_ON_ERROR)) || !rename($temporary, $this->file)) {
            throw new \RuntimeException("Could not write {$this->file}.");
        }
    }
}
