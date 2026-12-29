<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Command;

use MauticPlugin\ArinoxOutreachBundle\Service\LeadReleaser;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;

#[AsCommand(name: 'arinox:outreach:release', description: 'Start a few new outreach contacts (weekdays).')]
final class ReleaseLeadsCommand extends Command
{
    public function __construct(private LeadReleaser $releaser)
    {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        try {
            $output->writeln($this->releaser->release(new \DateTimeImmutable()));
        } catch (\Throwable $e) {
            $output->writeln('<error>'.$e->getMessage().'</error>');

            return Command::FAILURE;
        }

        return Command::SUCCESS;
    }
}
